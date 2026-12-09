using System.Numerics;
using Dalamud.Bindings.ImGui;
using Dalamud.Interface.Windowing;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>Settings: your statics (name, server URL, key, Test connection) and the visible hours.</summary>
public sealed class ConfigWindow : Window
{
    static readonly Vector4 Red = new(1f, 0.4f, 0.4f, 1f);
    static readonly Vector4 Green = new(0.4f, 1f, 0.4f, 1f);

    readonly Configuration config;
    readonly StaticClients clients;

    /// <summary>Text boxes edit these copies; they are written to the config when the box loses focus.</summary>
    sealed class Row
    {
        public string Name = "", Url = "", Key = "";
        public readonly Pending<ApiResult<MeResponse>> Test = new();
        public string Status = "";
        public bool StatusIsError;
    }

    readonly Dictionary<StaticConfig, Row> rows = new();

    public ConfigWindow(Configuration config, StaticClients clients) : base("Raid Scheduler settings###RaidSchedulerConfig")
    {
        this.config = config;
        this.clients = clients;
        Size = new Vector2(460, 380);
        SizeCondition = ImGuiCond.FirstUseEver;
    }

    Row RowFor(StaticConfig s)
    {
        if (!rows.TryGetValue(s, out var row))
            rows[s] = row = new Row { Name = s.Name, Url = s.Url, Key = s.Key };
        return row;
    }

    public override void Draw()
    {
        config.Normalize();
        ImGui.TextUnformatted("Your statics");
        ImGui.TextDisabled("Run /register in the static's Discord server to get its key. The main window shows the active one.");

        StaticConfig? remove = null;
        for (int i = 0; i < config.Statics.Count; i++)
        {
            var s = config.Statics[i];
            var row = RowFor(s);
            var isActive = i == config.ActiveIndex;
            ImGui.PushID(i);

            if (ImGui.CollapsingHeader($"{Calendar.DisplayName(s.Name, i)}{(isActive ? "  (active)" : "")}###static{i}", ImGuiTreeNodeFlags.DefaultOpen))
            {
                ImGui.InputText("Name", ref row.Name, 60);
                if (ImGui.IsItemDeactivatedAfterEdit()) { s.Name = row.Name.Trim(); config.Save(); }

                ImGui.InputText("Server URL", ref row.Url, 200);
                if (ImGui.IsItemDeactivatedAfterEdit()) { s.Url = row.Url.Trim(); config.Save(); }

                ImGui.InputText("Member key", ref row.Key, 100, ImGuiInputTextFlags.Password);
                if (ImGui.IsItemDeactivatedAfterEdit()) { s.Key = row.Key.Trim(); config.Save(); }

                DrawTest(s, row);

                // The active static can't be removed: switch to another in the main window first.
                var cannotRemove = isActive || row.Test.IsRunning;
                if (cannotRemove) ImGui.BeginDisabled();
                if (ImGui.Button("Remove")) remove = s;
                if (cannotRemove) ImGui.EndDisabled();
                if (isActive) { ImGui.SameLine(); ImGui.TextDisabled("Switch to another static in the main window to remove this one."); }
            }
            ImGui.PopID();
        }

        if (remove is not null)
        {
            var idx = config.Statics.IndexOf(remove);
            if (idx >= 0)
            {
                config.Statics.RemoveAt(idx);
                if (idx < config.ActiveIndex) config.ActiveIndex--; // keep pointing at the same static
                rows.Remove(remove);
                config.Normalize();
                config.Save();
            }
        }

        if (ImGui.Button("Add static"))
        {
            config.Statics.Add(new StaticConfig());
            config.Save();
        }

        ImGui.Separator();
        var start = config.VisibleStartHour;
        var end = config.VisibleEndHour;
        if (ImGui.SliderInt("First hour shown", ref start, 0, 23, $"{start:00}:00")) { config.VisibleStartHour = start; config.Save(); }
        if (ImGui.SliderInt("Last hour ends at", ref end, 0, 23, $"{end:00}:00")) { config.VisibleEndHour = end; config.Save(); }
        ImGui.TextDisabled("Hours outside this range are hidden, not deleted. 17:00 to 02:00 shows 17:00-01:00.");
    }

    void DrawTest(StaticConfig s, Row row)
    {
        // Pick up a finished test (never blocks).
        if (row.Test.TryTake(out var result) && result is not null)
        {
            row.StatusIsError = !result.Ok;
            row.Status = result.Ok
                ? $"Connected as {result.Value!.DisplayName}{(result.Value.IsLeader ? " (leader)" : "")}"
                : ErrorText.Describe(result.Error!);
        }

        var running = row.Test.IsRunning;
        if (running) ImGui.BeginDisabled();
        if (ImGui.Button("Test connection")) row.Test.TryStart(clients.For(s).GetMeAsync);
        if (running) ImGui.EndDisabled();
        ImGui.SameLine();
        if (running) ImGui.TextUnformatted("Testing...");
        else if (row.Status.Length > 0) Ui.ColoredText(row.StatusIsError ? Red : Green, row.Status);
    }
}
