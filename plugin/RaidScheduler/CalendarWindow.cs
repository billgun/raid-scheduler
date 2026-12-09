using System.Numerics;
using Dalamud.Bindings.ImGui;
using Dalamud.Interface.Windowing;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>
/// Upcoming confirmed raids from every static, by day, with overlaps between statics marked. It only reads: it
/// never changes anything and never blocks a booking. Loads when it opens and on Refresh, one request per static;
/// a static that fails shows its error and the others still list.
/// </summary>
public sealed class CalendarWindow : Window
{
    static readonly TimeZoneInfo Local = TimeZoneInfo.Local;
    static readonly Vector4 Red = new(1f, 0.4f, 0.4f, 1f);

    readonly Configuration config;
    readonly StaticClients clients;

    sealed class Source
    {
        public string Name = "";
        public readonly Pending<ApiResult<WeekData>> Load = new();
        public string? Error;
        public List<RaidSummary> Raids = new();
    }

    List<Source> sources = new();
    IReadOnlyList<CalendarEntry> entries = Array.Empty<CalendarEntry>();
    bool everLoaded;

    public CalendarWindow(Configuration config, StaticClients clients) : base("Raid calendar###RaidSchedulerCalendar")
    {
        this.config = config;
        this.clients = clients;
        Size = new Vector2(520, 420);
        SizeCondition = ImGuiCond.FirstUseEver;
    }

    bool Running => sources.Any(s => s.Load.IsRunning);

    public override void OnOpen() => Reload();

    void Reload()
    {
        if (Running) return;
        config.Normalize();
        var now = TimeSlots.NowSlot(DateTimeOffset.UtcNow);
        var names = UniqueNames();
        var fresh = new List<Source>();
        for (int i = 0; i < config.Statics.Count; i++)
        {
            var s = config.Statics[i];
            var src = new Source { Name = names[i] };
            var client = clients.For(s);
            src.Load.TryStart(() => client.GetWeekAsync(now, now + 336));
            fresh.Add(src);
        }
        sources = fresh;
        entries = Array.Empty<CalendarEntry>();
        everLoaded = true;
    }

    /// <summary>Display names, made unique so two statics with the same name are still told apart.</summary>
    List<string> UniqueNames()
    {
        var names = new List<string>();
        for (int i = 0; i < config.Statics.Count; i++)
        {
            var baseName = Calendar.DisplayName(config.Statics[i].Name, i);
            var name = baseName;
            for (int n = 2; names.Contains(name); n++) name = $"{baseName} ({n})";
            names.Add(name);
        }
        return names;
    }

    public override void Draw()
    {
        var changed = false;
        foreach (var src in sources)
        {
            if (!src.Load.TryTake(out var result) || result is null) continue;
            changed = true;
            if (result.Ok) { src.Error = null; src.Raids = result.Value!.Raids; }
            else { src.Error = ErrorText.Describe(result.Error!); src.Raids = new(); }
        }
        if (changed)
            entries = Calendar.Build(sources.Select(s => (s.Name, (IEnumerable<RaidSummary>)s.Raids)), TimeSlots.NowSlot(DateTimeOffset.UtcNow));

        var running = Running;
        if (running) ImGui.BeginDisabled();
        if (ImGui.Button("Refresh")) Reload();
        if (running) ImGui.EndDisabled();
        ImGui.SameLine();
        ImGui.TextUnformatted(running ? "Loading..." : "Upcoming confirmed raids, next 2 weeks, all your statics");

        foreach (var src in sources.Where(s => s.Error is not null))
            Ui.ColoredText(Red, $"{src.Name}: {src.Error}");

        ImGui.Separator();
        if (!everLoaded) { ImGui.TextDisabled("Nothing loaded yet."); return; }
        if (entries.Count == 0 && !running) { ImGui.TextDisabled("No upcoming raids."); return; }

        DateTime? day = null;
        foreach (var e in entries)
        {
            var s = TimeSlots.ToLocal(e.Raid.StartSlot, Local);
            var end = TimeSlots.ToLocal(e.Raid.EndSlot, Local);
            if (day != s.Date)
            {
                day = s.Date;
                ImGui.Spacing();
                ImGui.TextUnformatted(s.ToString("dddd MMM d"));
            }
            var what = string.Join(" - ", new[] { e.Raid.DutyName, e.Raid.Title }.Where(x => !string.IsNullOrWhiteSpace(x)));
            ImGui.TextUnformatted($"  {s:HH:mm}-{end:HH:mm}  [{e.StaticName}]  {what}");
            if (e.ClashesWith.Count > 0)
            {
                ImGui.SameLine();
                Ui.ColoredText(Red, $"overlaps with {string.Join(", ", e.ClashesWith)}");
            }
        }
    }
}
