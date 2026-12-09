using Dalamud.Game.Command;
using Dalamud.Interface.Windowing;
using Dalamud.Plugin;
using Dalamud.Plugin.Services;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>
/// Plugin entry point. Owns the one HttpClient, the API client and the windows.
/// Nothing here sends a request by itself: requests only start from a button press (see Pending).
/// </summary>
public sealed class Plugin : IDalamudPlugin
{
    const string CommandName = "/raidsched";

    readonly IDalamudPluginInterface pluginInterface;
    readonly ICommandManager commands;
    readonly HttpClient http;
    readonly WindowSystem windows = new("RaidScheduler");
    readonly ConfigWindow configWindow;

    public Plugin(IDalamudPluginInterface pluginInterface, ICommandManager commands)
    {
        this.pluginInterface = pluginInterface;
        this.commands = commands;

        var config = pluginInterface.GetPluginConfig() as Configuration ?? new Configuration();
        config.Initialize(pluginInterface);

        // ApiClient enforces its own 10 second timeout, so the HttpClient's is switched off.
        http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        var api = new ApiClient(http, () => (config.ServerUrl, config.MemberKey));

        configWindow = new ConfigWindow(config, api);
        windows.AddWindow(configWindow);

        commands.AddHandler(CommandName, new CommandInfo(OnCommand)
        {
            HelpMessage = "Open Raid Scheduler. Use \"/raidsched config\" for settings.",
        });
        pluginInterface.UiBuilder.Draw += windows.Draw;
        pluginInterface.UiBuilder.OpenConfigUi += ToggleConfig;
    }

    void OnCommand(string command, string args)
    {
        // The main window arrives in the next task; until then the command opens settings.
        ToggleConfig();
    }

    void ToggleConfig() => configWindow.Toggle();

    public void Dispose()
    {
        pluginInterface.UiBuilder.Draw -= windows.Draw;
        pluginInterface.UiBuilder.OpenConfigUi -= ToggleConfig;
        commands.RemoveHandler(CommandName);
        windows.RemoveAllWindows();
        http.Dispose();
    }
}
