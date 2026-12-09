using System.Numerics;
using Dalamud.Bindings.ImGui;
using Dalamud.Interface.Windowing;

namespace RaidScheduler;

/// <summary>Settings: the server address, the sign-in status, and the visible hours.</summary>
public sealed class ConfigWindow : Window
{
    readonly Configuration config;
    readonly Action openSignIn;
    readonly Action openStatics;

    /// <summary>The text box edits this copy; it is written to the config when the box loses focus.</summary>
    string url;

    public ConfigWindow(Configuration config, Action openSignIn, Action openStatics) : base("Raid Scheduler settings###RaidSchedulerConfig")
    {
        this.config = config;
        this.openSignIn = openSignIn;
        this.openStatics = openStatics;
        url = config.ServerUrl;
        Size = new Vector2(460, 300);
        SizeCondition = ImGuiCond.FirstUseEver;
    }

    public override void Draw()
    {
        ImGui.InputText("Server URL", ref url, 200);
        if (ImGui.IsItemDeactivatedAfterEdit())
        {
            var typed = url.Trim();
            if (typed != config.ServerUrl)
            {
                // A session token belongs to the server that issued it: never carry it to another address.
                config.ClearSession();
                config.ServerUrl = typed;
                config.Save();
            }
        }
        ImGui.TextDisabled("Only change this if you run your own server. Changing it signs you out. Your sign-in is only ever sent to this address.");

        ImGui.Separator();
        if (config.IsSignedIn)
        {
            ImGui.TextUnformatted($"Signed in as {config.SignedInAs}");
            ImGui.SameLine();
            if (ImGui.Button("Sign out...")) openSignIn(); // the sign-in window holds both sign-out buttons
            ImGui.SameLine();
            if (ImGui.Button("Statics")) openStatics();
        }
        else
        {
            ImGui.TextUnformatted("Not signed in.");
            ImGui.SameLine();
            if (ImGui.Button("Sign in with Discord")) openSignIn();
        }

        ImGui.Separator();
        var start = config.VisibleStartHour;
        var end = config.VisibleEndHour;
        if (ImGui.SliderInt("First hour shown", ref start, 0, 23, $"{start:00}:00")) { config.VisibleStartHour = start; config.Save(); }
        if (ImGui.SliderInt("Last hour ends at", ref end, 0, 23, $"{end:00}:00")) { config.VisibleEndHour = end; config.Save(); }
        ImGui.TextDisabled("Hours outside this range are hidden, not deleted. 17:00 to 02:00 shows 17:00-01:00.");
    }
}
