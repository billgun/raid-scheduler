using System.Numerics;
using Dalamud.Bindings.ImGui;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>
/// The "All calendars" view: one week of confirmed raids from every joined static, each in its static's colour, with
/// the hours where two statics have a raid at once marked in amber. It only reads. One request per load, started
/// from a button press by <see cref="Load"/>; <see cref="Draw"/> picks up the result and never waits.
/// </summary>
sealed class AllCalendarsView
{
    static readonly TimeZoneInfo Local = TimeZoneInfo.Local;
    static readonly Vector4 Red = new(1f, 0.4f, 0.4f, 1f);
    static readonly Vector4 Ink = new(0.08f, 0.08f, 0.10f, 1f);
    static readonly Vector4 Empty = new(0.20f, 0.20f, 0.22f, 1f);

    sealed record Loaded(ApiResult<OverviewResponse> Result, WeekWindow Window, VisibleHours Hours, int Generation, string Token);

    readonly Configuration config;
    readonly ApiClient api;
    readonly Action<long> openStatic;
    readonly Pending<Loaded> load = new();

    DateTime viewDate = DateTime.Today;
    WeekWindow? window;
    VisibleHours hours = new(17, 2);
    List<OverviewRaid> raids = new();
    IReadOnlyList<Overlap> overlaps = Array.Empty<Overlap>();
    string? error;
    int generation;   // bumped by Reset, so an answer that arrives after a sign-out or a leave is dropped

    public AllCalendarsView(Configuration config, ApiClient api, Action<long> openStatic)
    {
        this.config = config;
        this.api = api;
        this.openStatic = openStatic;
    }

    public bool IsRunning => load.IsRunning;

    /// <summary>Forgets everything shown (sign-out, left a static).</summary>
    public void Reset()
    {
        generation++;
        viewDate = DateTime.Today;
        window = null;
        raids = new();
        overlaps = Array.Empty<Overlap>();
        error = null;
    }

    /// <summary>Starts a load of the viewed week. Call it from a user action only.</summary>
    public void Load(bool thisWeek = false)
    {
        if (thisWeek) viewDate = DateTime.Today;
        var h = new VisibleHours(Math.Clamp(config.VisibleStartHour, 0, 23), Math.Clamp(config.VisibleEndHour, 0, 23));
        var w = WeekWindow.For(viewDate, Local, h.OverflowHours);
        if (!load.IsRunning) load.TryTake(out _); // an old finished answer must not block this load
        var gen = generation;
        var token = config.SessionToken;
        load.TryStart(async () => new Loaded(await api.GetOverviewAsync(w.From, w.To), w, h, gen, token));
    }

    string NameOf(long groupId)
    {
        var s = config.KnownStatics.FirstOrDefault(x => x.GroupId == groupId);
        return s is null ? $"Static {groupId}" : Configuration.Label(s);
    }

    int IndexOf(long groupId) => Math.Max(0, config.KnownStatics.FindIndex(x => x.GroupId == groupId));

    public void Draw()
    {
        if (load.TryTake(out var done) && done is not null && done.Generation == generation && done.Token == config.SessionToken)
        {
            if (done.Result.Ok)
            {
                error = null;
                window = done.Window;
                hours = done.Hours;
                raids = done.Result.Value!.Raids;
                overlaps = Overlaps.Find(raids);
            }
            else error = config.Describe(done.Result.Error!);
        }

        var running = load.IsRunning;
        if (running) ImGui.BeginDisabled();
        if (ImGui.Button("<##allprev")) Step(-7);
        ImGui.SameLine();
        if (ImGui.Button(">##allnext")) Step(7);
        ImGui.SameLine();
        if (ImGui.Button("Refresh##allrefresh")) { error = null; Load(); }
        if (running) ImGui.EndDisabled();
        ImGui.SameLine();
        ImGui.TextUnformatted(window is null ? "All calendars" : $"All calendars  |  Week of {window.MondayLocal:MMM d}" + (running ? "  (loading...)" : ""));

        if (error is not null) Ui.ColoredText(Red, error);
        if (window is null)
        {
            ImGui.TextDisabled(running ? "Loading..." : "Nothing loaded. Press Refresh.");
            return;
        }

        DrawLegend();
        DrawGrid(window);
        DrawOverlaps();
    }

    void Step(int days)
    {
        viewDate = (window?.MondayLocal ?? viewDate).AddDays(days);
        error = null;
        Load();
    }

    void DrawLegend()
    {
        for (var i = 0; i < config.KnownStatics.Count; i++)
        {
            ImGui.ColorButton($"##leg{i}", Ui.StaticColor(i), ImGuiColorEditFlags.NoTooltip, new Vector2(12, 12));
            ImGui.SameLine();
            ImGui.TextUnformatted(Configuration.Label(config.KnownStatics[i]));
            ImGui.SameLine();
        }
        ImGui.ColorButton("##legover", Ui.Gold, ImGuiColorEditFlags.NoTooltip, new Vector2(12, 12));
        ImGui.SameLine();
        ImGui.TextUnformatted("Overlap");
    }

    void DrawGrid(WeekWindow w)
    {
        if (!ImGui.BeginTable("allgrid", WeekGrid.Days + 1, ImGuiTableFlags.SizingFixedFit | ImGuiTableFlags.Borders)) return;
        ImGui.TableSetupColumn("");
        for (var d = 0; d < WeekGrid.Days; d++) ImGui.TableSetupColumn(w.MondayLocal.AddDays(d).ToString("ddd d"));
        ImGui.TableHeadersRow();

        for (var r = 0; r < hours.Rows.Count; r++)
        {
            ImGui.TableNextRow();
            ImGui.TableSetColumnIndex(0);
            ImGui.TextUnformatted($"{hours.Rows[r]:00}:00");
            for (var d = 0; d < WeekGrid.Days; d++)
            {
                ImGui.TableSetColumnIndex(d + 1);
                DrawCell(w, d, r);
            }
        }
        ImGui.EndTable();
    }

    void DrawCell(WeekWindow w, int d, int r)
    {
        var slot = CellSlots.SlotAt(w, hours, Local, d, r);
        var here = raids.Where(x => x.StartSlot <= slot && slot < x.EndSlot).ToList();
        var groups = here.Select(x => x.GroupId).Distinct().ToList();
        var clash = overlaps.Any(o => o.StartSlot <= slot && slot < o.EndSlot);

        Vector4 colour = Empty;
        string text = "";
        if (clash) { colour = Ui.Gold; text = $"{groups.Count}x"; }
        else if (groups.Count == 1)
        {
            colour = Ui.StaticColor(IndexOf(groups[0]));
            text = Configuration.Label(config.KnownStatics.FirstOrDefault(s => s.GroupId == groups[0]) ?? new StaticInfo(groups[0], "", true))[..1];
        }

        ImGui.PushStyleColor(ImGuiCol.Button, colour);
        ImGui.PushStyleColor(ImGuiCol.ButtonHovered, colour * 1.1f);
        ImGui.PushStyleColor(ImGuiCol.ButtonActive, colour * 1.2f);
        if (here.Count > 0) ImGui.PushStyleColor(ImGuiCol.Text, Ink);
        var clicked = ImGui.Button($"{text}##a{d}_{r}", new Vector2(70, 24));
        if (here.Count > 0) ImGui.PopStyleColor();
        ImGui.PopStyleColor(3);

        if (here.Count > 0 && ImGui.IsItemHovered())
            Ui.Tooltip(string.Join("\n", here.Select(x => $"{NameOf(x.GroupId)}: {Describe(x)}")));
        if (clicked && groups.Count == 1) openStatic(groups[0]);
    }

    static string Describe(OverviewRaid x)
    {
        var what = string.Join(" - ", new[] { x.DutyName, x.Title }.Where(s => !string.IsNullOrWhiteSpace(s)));
        var s = TimeSlots.ToLocal(x.StartSlot, Local);
        var e = TimeSlots.ToLocal(x.EndSlot, Local);
        return $"{s:ddd HH:mm}-{e:HH:mm}" + (what.Length > 0 ? "  " + what : "");
    }

    void DrawOverlaps()
    {
        ImGui.Separator();
        ImGui.TextUnformatted("Overlaps this week");
        if (overlaps.Count == 0) { ImGui.TextDisabled("None."); return; }
        foreach (var o in overlaps)
        {
            var s = TimeSlots.ToLocal(o.StartSlot, Local);
            var e = TimeSlots.ToLocal(o.EndSlot, Local);
            Ui.ColoredText(Ui.Gold, $"{s:ddd MMM d, HH:mm}-{e:HH:mm}  {NameOf(o.GroupIdA)} + {NameOf(o.GroupIdB)}");
        }
    }
}
