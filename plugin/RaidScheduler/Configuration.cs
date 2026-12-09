using Dalamud.Configuration;
using Dalamud.Plugin;

namespace RaidScheduler;

/// <summary>One static: a name of your choice, its Worker's address and your key for it (from /register).</summary>
[Serializable]
public sealed class StaticConfig
{
    public string Name { get; set; } = "";

    /// <summary>The Worker's address. Editable, as the Dalamud guidelines recommend.</summary>
    public string Url { get; set; } = Configuration.DefaultUrl;

    public string Key { get; set; } = "";
}

/// <summary>Settings saved by Dalamud as the plugin's JSON config.</summary>
[Serializable]
public class Configuration : IPluginConfiguration
{
    public const string DefaultUrl = "https://raid-scheduler.billgun.workers.dev";

    public int Version { get; set; } = 2;

    /// <summary>Every static you belong to. Never empty after <see cref="Normalize"/>.</summary>
    // Starts empty on purpose: Dalamud loads the saved file with Newtonsoft, which ADDS saved items to a list
    // that already has some, so a default entry here would be duplicated at the front on every restart.
    public List<StaticConfig> Statics { get; set; } = new();

    /// <summary>Which static the main window shows.</summary>
    public int ActiveIndex { get; set; }

    /// <summary>Visible grid rows: StartHour through EndHour (exclusive, may wrap past midnight).</summary>
    public int VisibleStartHour { get; set; } = 17;
    public int VisibleEndHour { get; set; } = 2;

    [NonSerialized] IDalamudPluginInterface? pluginInterface;

    public void Initialize(IDalamudPluginInterface pi) => pluginInterface = pi;

    public void Save() => pluginInterface?.SavePluginConfig(this);

    /// <summary>Repairs the list after loading or editing: at least one static, and a valid active index.</summary>
    public void Normalize()
    {
        if (Statics.Count == 0) Statics.Add(new StaticConfig());
        ActiveIndex = Math.Clamp(ActiveIndex, 0, Statics.Count - 1);
    }

    public StaticConfig GetActive()
    {
        Normalize();
        return Statics[ActiveIndex];
    }
}
