using System.Numerics;
using Dalamud.Bindings.ImGui;
using Dalamud.Interface.Windowing;
using Dalamud.Utility;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>
/// Sign in with Discord: the plugin asks the Worker for a sign-in link, the user approves in their browser, and
/// types the code the browser shows back here. A code someone else sent you would sign THEM in as you, so the
/// window says to only type a code you saw yourself. Signed in, it shows who you are and the two sign-out buttons.
/// </summary>
public sealed class SignInWindow : Window
{
    static readonly Vector4 Red = new(1f, 0.4f, 0.4f, 1f);
    static readonly Vector4 Green = new(0.4f, 1f, 0.4f, 1f);

    readonly Configuration config;
    readonly StaticClients clients;
    readonly Action onSessionChanged;

    readonly Pending<ApiResult<LoginStart>> start = new();
    readonly Pending<ApiResult<SessionResponse>> exchange = new();
    readonly Pending<ApiResult<StaticsResponse>> loadStatics = new();
    readonly Pending<ApiResult<bool>> signOut = new();

    LoginStart? login;
    string code = "";
    string? error;
    string? notice;
    bool confirmAll;
    bool signingOutAll;

    public SignInWindow(Configuration config, StaticClients clients, Action onSessionChanged)
        : base("Sign in with Discord###RaidSchedulerSignIn")
    {
        this.config = config;
        this.clients = clients;
        this.onSessionChanged = onSessionChanged;
        Size = new Vector2(440, 260);
        SizeCondition = ImGuiCond.FirstUseEver;
    }

    bool Busy => start.IsRunning || exchange.IsRunning || loadStatics.IsRunning || signOut.IsRunning;

    public override void OnOpen()
    {
        error = null;
        confirmAll = false;
    }

    public override void Draw()
    {
        if (start.TryTake(out var started) && started is not null)
        {
            if (started.Ok) { login = started.Value; code = ""; error = null; }
            else error = config.Describe(started.Error!);
        }
        if (exchange.TryTake(out var exchanged) && exchanged is not null) OnExchanged(exchanged);
        if (loadStatics.TryTake(out var statics) && statics is not null) OnStatics(statics);
        if (signOut.TryTake(out var signedOut) && signedOut is not null) OnSignedOut(signedOut);

        if (error is not null) Ui.ColoredText(Red, error);
        if (notice is not null) Ui.ColoredText(Green, notice);

        if (config.IsSignedIn) DrawSignedIn();
        else DrawSignIn();
    }

    // ---- not signed in --------------------------------------------------------------------------

    void DrawSignIn()
    {
        if (login is null)
        {
            ImGui.TextWrapped("Sign in with your Discord account to see your statics. Nothing is sent until you press the button.");
            if (Busy) ImGui.BeginDisabled();
            if (ImGui.Button("Sign in with Discord")) { error = null; notice = null; start.TryStart(clients.Anonymous.StartLoginAsync); }
            if (Busy) ImGui.EndDisabled();
            if (start.IsRunning) { ImGui.SameLine(); ImGui.TextUnformatted("Starting..."); }
            return;
        }

        ImGui.TextWrapped("1. Open the sign-in page and approve on Discord.");
        // The link only opens on this button press, never by itself.
        // Only open an https link on the configured server: a wrong server must not make the shell open anything else.
        var linkOk = Uri.TryCreate(login.Url, UriKind.Absolute, out var link) && link.Scheme == Uri.UriSchemeHttps
                     && Uri.TryCreate(config.ServerUrl.Trim(), UriKind.Absolute, out var server)
                     && string.Equals(link.Host, server.Host, StringComparison.OrdinalIgnoreCase);
        if (!linkOk) ImGui.BeginDisabled();
        if (ImGui.Button("Open in browser")) Util.OpenLink(login.Url);
        if (!linkOk) { ImGui.EndDisabled(); Ui.ColoredText(Red, "The server sent a link that is not on your server address. Start over."); }
        ImGui.Spacing();
        ImGui.TextWrapped("2. After approving on Discord, type the code shown in your browser. Only type a code you saw yourself.");
        ImGui.SetNextItemWidth(180);
        ImGui.InputText("Code", ref code, 20);

        var cannotSubmit = Busy || string.IsNullOrWhiteSpace(code);
        if (cannotSubmit) ImGui.BeginDisabled();
        if (ImGui.Button("Submit"))
        {
            error = null;
            var id = login.LoginId;
            var typed = code;
            exchange.TryStart(() => clients.Anonymous.ExchangeCodeAsync(id, typed));
        }
        if (cannotSubmit) ImGui.EndDisabled();
        ImGui.SameLine();
        if (ImGui.Button("Start over")) { login = null; code = ""; error = null; }
        if (exchange.IsRunning) { ImGui.SameLine(); ImGui.TextUnformatted("Checking..."); }
    }

    void OnExchanged(ApiResult<SessionResponse> r)
    {
        if (!r.Ok)
        {
            error = config.Describe(r.Error!);
            // The Worker ends a sign-in after 10 minutes or 5 wrong codes: nothing left to retry on.
            if (r.Error!.Code == "login_expired") { login = null; code = ""; }
            return;
        }
        config.SessionToken = r.Value!.Token;
        config.SignedInAs = r.Value.DisplayName;
        config.ActiveStaticId = 0;
        config.KnownStatics = new();
        config.Save();
        login = null;
        code = "";
        error = null;
        notice = null;
        loadStatics.TryStart(clients.Anonymous.GetStaticsAsync); // then the main window has something to show
        onSessionChanged();
    }

    void OnStatics(ApiResult<StaticsResponse> r)
    {
        if (!r.Ok) { error = config.Describe(r.Error!); return; }
        config.SetStatics(r.Value!.Statics);
        onSessionChanged();
        IsOpen = false;
    }

    // ---- signed in ------------------------------------------------------------------------------

    void DrawSignedIn()
    {
        ImGui.TextUnformatted($"Signed in as {config.SignedInAs}");
        if (loadStatics.IsRunning) ImGui.TextDisabled("Loading your statics...");
        ImGui.Spacing();

        var locked = Busy;
        if (locked) ImGui.BeginDisabled();
        if (ImGui.Button("Sign out")) { error = null; confirmAll = false; signingOutAll = false; signOut.TryStart(clients.Anonymous.SignOutAsync); }
        ImGui.SameLine();
        if (!confirmAll)
        {
            if (ImGui.Button("Sign out everywhere")) confirmAll = true;
        }
        else
        {
            ImGui.TextUnformatted("Sign out of all devices?");
            ImGui.SameLine();
            if (ImGui.Button("Yes, sign out everywhere"))
            {
                confirmAll = false;
                error = null;
                signingOutAll = true;
                signOut.TryStart(clients.Anonymous.SignOutEverywhereAsync);
            }
            ImGui.SameLine();
            if (ImGui.Button("Cancel")) confirmAll = false;
        }
        if (locked) ImGui.EndDisabled();
        if (signOut.IsRunning) { ImGui.SameLine(); ImGui.TextUnformatted("Signing out..."); }
        ImGui.Spacing();
        ImGui.TextDisabled("Sign out ends this sign-in. Sign out everywhere ends it on every device you used.");
    }

    void OnSignedOut(ApiResult<bool> r)
    {
        // The local sign-in goes either way: the user asked to be signed out here.
        config.ClearSession();
        onSessionChanged();
        login = null;
        code = "";
        if (r.Ok) { error = null; notice = signingOutAll ? "Signed out of all devices." : "Signed out."; }
        else
        {
            error = null;
            notice = null;
            error = "Signed out here, but the server could not be reached, so the sign-in may still be active there. " +
                    "Sign in again and use Sign out everywhere if this is a shared computer.";
        }
        signingOutAll = false;
    }
}
