using System.Numerics;
using Dalamud.Bindings.ImGui;
using Dalamud.Interface.Windowing;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>
/// Your statics: the ones you have joined, and the ones you could join because you are in their Discord server.
/// Loads when it opens and on Refresh; Join registers you (the Worker checks the server and the raider role).
/// </summary>
public sealed class StaticsWindow : Window
{
    static readonly Vector4 Red = new(1f, 0.4f, 0.4f, 1f);
    static readonly Vector4 Green = new(0.4f, 1f, 0.4f, 1f);

    readonly Configuration config;
    readonly StaticClients clients;
    readonly Action openSignIn;
    readonly Action onSessionChanged;

    readonly Pending<ApiResult<StaticsResponse>> load = new();
    readonly Pending<ApiResult<StaticInfo>> join = new();

    List<StaticInfo> statics = new();
    bool everLoaded;
    string? error;
    string? notice;

    public StaticsWindow(Configuration config, StaticClients clients, Action openSignIn, Action onSessionChanged)
        : base("Your statics###RaidSchedulerStatics")
    {
        this.config = config;
        this.clients = clients;
        this.openSignIn = openSignIn;
        this.onSessionChanged = onSessionChanged;
        Size = new Vector2(420, 320);
        SizeCondition = ImGuiCond.FirstUseEver;
    }

    bool Busy => load.IsRunning || join.IsRunning;

    public override void OnOpen()
    {
        error = null;
        notice = null;
        Reload();
    }

    void Reload()
    {
        if (!config.IsSignedIn) return;
        load.TryStart(clients.Anonymous.GetStaticsAsync);
    }

    public override void Draw()
    {
        if (load.TryTake(out var loaded) && loaded is not null)
        {
            everLoaded = true;
            if (loaded.Ok)
            {
                error = null;
                statics = loaded.Value!.Statics;
                config.SetStatics(statics); // refreshes the picker's cache; drops statics I'm no longer in
                onSessionChanged();
            }
            else error = config.Describe(loaded.Error!);
        }
        if (join.TryTake(out var joined) && joined is not null)
        {
            if (joined.Ok) { notice = $"Joined {Configuration.Label(joined.Value!)}."; error = null; Reload(); }
            else { notice = null; error = config.Describe(joined.Error!); }
        }

        if (!config.IsSignedIn)
        {
            ImGui.TextWrapped("Sign in with Discord to see your statics.");
            if (ImGui.Button("Sign in with Discord")) openSignIn();
            return;
        }

        if (error is not null) Ui.ColoredText(Red, error);
        if (notice is not null) Ui.ColoredText(Green, notice);

        var busy = Busy;
        if (busy) ImGui.BeginDisabled();
        if (ImGui.Button("Refresh")) { error = null; notice = null; Reload(); }
        if (busy) ImGui.EndDisabled();
        ImGui.SameLine();
        ImGui.TextUnformatted(load.IsRunning ? "Loading..." : "Statics in your Discord servers");
        ImGui.Separator();

        if (!everLoaded) { ImGui.TextDisabled("Nothing loaded yet."); return; }
        if (statics.Count == 0 && !load.IsRunning)
        {
            ImGui.TextWrapped("No statics found. A static appears here when you are in its Discord server and a leader has run /setup there. " +
                              "If you joined that server after signing in, sign out and sign in again.");
            return;
        }

        foreach (var s in statics)
        {
            ImGui.PushID((int)(s.GroupId & 0x7fffffff));
            ImGui.TextUnformatted(Configuration.Label(s));
            ImGui.SameLine(280);
            if (s.Joined) ImGui.TextDisabled("joined");
            else
            {
                if (busy) ImGui.BeginDisabled();
                if (ImGui.Button("Join")) { error = null; notice = null; var id = s.GroupId; join.TryStart(() => clients.Anonymous.JoinStaticAsync(id)); }
                if (busy) ImGui.EndDisabled();
            }
            ImGui.PopID();
        }
    }
}
