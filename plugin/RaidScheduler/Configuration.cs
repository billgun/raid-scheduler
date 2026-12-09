using Dalamud.Configuration;
using Dalamud.Plugin;

namespace RaidScheduler;

/// <summary>Settings saved by Dalamud as the plugin's JSON config.</summary>
[Serializable]
public class Configuration : IPluginConfiguration
{
    public int Version { get; set; } = 1;

    /// <summary>The Worker's address. Editable, as the Dalamud guidelines recommend.</summary>
    public string ServerUrl { get; set; } = "https://raid-scheduler.billgun.workers.dev";

    /// <summary>The member key from /register in Discord.</summary>
    public string MemberKey { get; set; } = "";

    /// <summary>Visible grid rows: StartHour through EndHour (exclusive, may wrap past midnight).</summary>
    public int VisibleStartHour { get; set; } = 17;
    public int VisibleEndHour { get; set; } = 2;

    [NonSerialized] IDalamudPluginInterface? pluginInterface;

    public void Initialize(IDalamudPluginInterface pi) => pluginInterface = pi;

    public void Save() => pluginInterface?.SavePluginConfig(this);
}
