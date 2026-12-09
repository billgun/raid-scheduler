using Dalamud.Bindings.ImGui;
using Dalamud.Interface.Windowing;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>Settings: server URL, member key, visible hours, and a Test connection button.</summary>
public sealed class ConfigWindow : Window
{
    readonly Configuration config;
    readonly ApiClient api;
    readonly Pending<ApiResult<MeResponse>> test = new();
    string status = "";
    bool statusIsError;

    // Text boxes edit these copies; they are written to the config when the box loses focus.
    string url;
    string key;

    public ConfigWindow(Configuration config, ApiClient api) : base("Raid Scheduler settings###RaidSchedulerConfig")
    {
        this.config = config;
        this.api = api;
        url = config.ServerUrl;
        key = config.MemberKey;
        Size = new System.Numerics.Vector2(420, 260);
        SizeCondition = ImGuiCond.FirstUseEver;
    }

    public override void Draw()
    {
        // Pick up a finished test (never blocks).
        if (test.TryTake(out var result) && result is not null)
        {
            statusIsError = !result.Ok;
            status = result.Ok
                ? $"Connected as {result.Value!.DisplayName}{(result.Value.IsLeader ? " (leader)" : "")}"
                : ErrorText.Describe(result.Error!);
        }

        ImGui.InputText("Server URL", ref url, 200);
        if (ImGui.IsItemDeactivatedAfterEdit()) { config.ServerUrl = url.Trim(); config.Save(); }

        ImGui.InputText("Member key", ref key, 100, ImGuiInputTextFlags.Password);
        if (ImGui.IsItemDeactivatedAfterEdit()) { config.MemberKey = key.Trim(); config.Save(); }
        ImGui.TextDisabled("Run /register in Discord to get your key.");

        ImGui.Separator();
        var start = config.VisibleStartHour;
        var end = config.VisibleEndHour;
        if (ImGui.SliderInt("First hour shown", ref start, 0, 23, $"{start:00}:00")) { config.VisibleStartHour = start; config.Save(); }
        if (ImGui.SliderInt("Last hour ends at", ref end, 0, 23, $"{end:00}:00")) { config.VisibleEndHour = end; config.Save(); }
        ImGui.TextDisabled("Hours outside this range are hidden, not deleted. 17:00 to 02:00 shows 17:00-01:00.");

        ImGui.Separator();
        var running = test.IsRunning;
        if (running) ImGui.BeginDisabled();
        if (ImGui.Button("Test connection")) test.TryStart(api.GetMeAsync);
        if (running) ImGui.EndDisabled();
        if (running) ImGui.SameLine();
        if (running) ImGui.TextUnformatted("Testing...");
        else if (status.Length > 0)
        {
            ImGui.SameLine();
            ImGui.TextColored(statusIsError ? new System.Numerics.Vector4(1f, 0.4f, 0.4f, 1f) : new System.Numerics.Vector4(0.4f, 1f, 0.4f, 1f), status);
        }
    }
}
