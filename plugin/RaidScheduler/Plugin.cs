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
    readonly MainWindow mainWindow;
    readonly CalendarWindow calendarWindow;
    readonly ConfirmDialog confirmDialog;
    readonly SignInWindow signInWindow;
    readonly StaticsWindow staticsWindow;

    public Plugin(IDalamudPluginInterface pluginInterface, ICommandManager commands, IDataManager dataManager)
    {
        this.pluginInterface = pluginInterface;
        this.commands = commands;

        var config = pluginInterface.GetPluginConfig() as Configuration ?? new Configuration();
        config.Initialize(pluginInterface);

        // ApiClient enforces its own 10 second timeout, so the HttpClient's is switched off.
        http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        var clients = new StaticClients(http, config);
        var api = clients.ForActive;

        // The sign-in and statics windows tell the main window when the sign-in or the active static changed.
        MainWindow? main = null;
        void SessionChanged() => main?.SessionChanged();

        signInWindow = new SignInWindow(config, clients, SessionChanged);
        staticsWindow = new StaticsWindow(config, clients, ToggleSignIn, SessionChanged);
        configWindow = new ConfigWindow(config, ToggleSignIn, ToggleStatics);
        confirmDialog = new ConfirmDialog(api, new DutyList(dataManager));
        calendarWindow = new CalendarWindow(config, clients);
        mainWindow = main = new MainWindow(config, api, confirmDialog, ToggleConfig, ToggleCalendar, ToggleSignIn, ToggleStatics);
        windows.AddWindow(signInWindow);
        windows.AddWindow(staticsWindow);
        windows.AddWindow(configWindow);
        windows.AddWindow(mainWindow);
        windows.AddWindow(calendarWindow);
        windows.AddWindow(confirmDialog);

        commands.AddHandler(CommandName, new CommandInfo(OnCommand)
        {
            HelpMessage = "Open Raid Scheduler. \"/raidsched signin\" to sign in, \"/raidsched statics\" for your statics, \"/raidsched config\" for settings, \"/raidsched calendar\" for the calendar.",
        });
        pluginInterface.UiBuilder.Draw += windows.Draw;
        pluginInterface.UiBuilder.OpenConfigUi += ToggleConfig;
        pluginInterface.UiBuilder.OpenMainUi += ToggleMain;
    }

    void OnCommand(string command, string args)
    {
        // "/raidsched" opens the grid, "/raidsched config" settings, "/raidsched calendar" the calendar.
        var arg = args.Trim();
        if (arg.Equals("config", StringComparison.OrdinalIgnoreCase)) ToggleConfig();
        else if (arg.Equals("calendar", StringComparison.OrdinalIgnoreCase)) ToggleCalendar();
        else if (arg.Equals("signin", StringComparison.OrdinalIgnoreCase)) ToggleSignIn();
        else if (arg.Equals("statics", StringComparison.OrdinalIgnoreCase)) ToggleStatics();
        else ToggleMain();
    }

    void ToggleConfig() => configWindow.Toggle();

    void ToggleMain() => mainWindow.Toggle();

    void ToggleSignIn() => signInWindow.Toggle();

    void ToggleStatics() => staticsWindow.Toggle();

    void ToggleCalendar() => calendarWindow.Toggle();

    public void Dispose()
    {
        pluginInterface.UiBuilder.Draw -= windows.Draw;
        pluginInterface.UiBuilder.OpenConfigUi -= ToggleConfig;
        pluginInterface.UiBuilder.OpenMainUi -= ToggleMain;
        commands.RemoveHandler(CommandName);
        windows.RemoveAllWindows();
        http.Dispose();
    }
}
