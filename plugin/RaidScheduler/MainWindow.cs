using System.Numerics;
using Dalamud.Bindings.ImGui;
using Dalamud.Interface;
using Dalamud.Interface.Windowing;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>
/// The week grid. Network calls only start from a button press or when the window opens, and run as
/// <see cref="Pending{T}"/>: Draw starts them and picks up the finished result, it never waits.
/// While any request runs, edits and buttons are disabled, so nothing can be sent twice.
/// </summary>
public sealed class MainWindow : Window
{
    static readonly TimeZoneInfo Local = TimeZoneInfo.Local;
    static readonly Vector4 Red = new(1f, 0.4f, 0.4f, 1f);

    readonly Configuration config;
    readonly ApiClient api;

    // What the last load brought back.
    MeResponse? me;
    VisibleHours hours = new(17, 2);
    WeekWindow? window;
    WeekGrid? grid;
    List<RaidSummary> upcoming = new();
    string? error;
    DateTime viewDate = DateTime.Today;

    // One request of each kind at a time.
    readonly Pending<LoadResult> load = new();
    readonly Pending<ApiResult<bool>> save = new();
    readonly Pending<CopyResult> copy = new();

    // Leader-only requests. Upcoming raids are reloaded on their own so unsaved grid edits are not lost.
    readonly Pending<ApiResult<RaidResponse>> cancel = new();
    readonly Pending<ApiResult<WeekData>> upcomingReload = new();
    readonly Pending<ApiResult<RaidResponse>> remind = new();
    readonly Pending<ApiResult<MeResponse>> notifySave = new();
    readonly Pending<ApiResult<StaticsResponse>> staticsRefresh = new();
    readonly Pending<ApiResult<bool>> leave = new();
    readonly AllCalendarsView all;
    readonly ConfirmDialog confirm;
    readonly Action openSettings;
    readonly Action openSignIn;
    readonly Action openStatics;
    string? loadedFor;      // "token|static" of the last full load, so a sign-in change reloads and nothing else does
    long? cancelAskId;      // the raid whose "Cancel this raid?" question is showing
    long? remindAskId;      // the raid whose "Remind N members?" question is showing
    string? refreshToken;   // the session a running statics refresh was started under
    string? notice;         // last outcome, e.g. "Raid posted." plus any DM failures
    bool showAll;           // the left column has "All calendars" selected instead of one static
    bool leaveAsk;          // "Leave this static?" is showing
    long leavingId;         // the static a running leave request is for
    WeekData? weekData;     // what the last week load brought back (saved availability, for best blocks and the raiders list)
    List<Block> blocks = new();

    // Click-drag painting: the first cell's new state is applied to every cell dragged over.
    bool dragging;
    bool dragValue;

    // Leader shift-drag selection inside one day column. Cleared whenever a new grid loads.
    readonly GridSelection selection = new();
    bool selecting;

    bool IsLeader => me?.IsLeader == true;

    sealed record LoadResult(
        ApiResult<MeResponse>? Me, ApiResult<WeekData>? Week, ApiResult<WeekData>? Upcoming,
        WeekWindow Window, VisibleHours Hours, long NowSlot);

    sealed record CopyResult(ApiResult<WeekData> Previous, WeekWindow PreviousWindow);

    public MainWindow(Configuration config, ApiClient api, ConfirmDialog confirm, Action openSettings, Action openSignIn, Action openStatics) : base("Raid Scheduler###RaidSchedulerMain")
    {
        this.config = config;
        this.api = api;
        this.confirm = confirm;
        this.openSettings = openSettings;
        this.openSignIn = openSignIn;
        this.openStatics = openStatics;
        all = new AllCalendarsView(config, api, id => { showAll = false; TrySwitchStatic(id); });
        confirm.OnPosted = OnRaidPosted;
        Size = new Vector2(980, 620);
        SizeCondition = ImGuiCond.FirstUseEver;

        // A gear in the title bar opens the settings window. Lower Priority sits closer to the default
        // buttons (burger, arrow, X), so a high one puts the gear leftmost of the group.
        TitleBarButtons.Add(new TitleBarButton
        {
            Icon = FontAwesomeIcon.Cog,
            Priority = 100,
            Click = _ => openSettings(),
            ShowTooltip = () => Ui.Tooltip("Settings"),
        });
    }

    bool Busy => load.IsRunning || save.IsRunning || copy.IsRunning;

    /// <summary>Any request at all. Switching static waits for this, so no answer lands on the wrong static.</summary>
    bool AnyRequestRunning => Busy || RaidBusy || notifySave.IsRunning || upcomingReload.IsRunning
        || leave.IsRunning || staticsRefresh.IsRunning || all.IsRunning;

    /// <summary>The window shows the active static (or All calendars); its name is in the title.</summary>
    public override void PreDraw()
    {
        var s = config.Active;
        WindowName = showAll ? "Raid Scheduler - All calendars###RaidSchedulerMain"
            : s is null ? "Raid Scheduler###RaidSchedulerMain"
            : $"Raid Scheduler - {Configuration.Label(s)}###RaidSchedulerMain";
    }

    bool CanLoad => config.IsSignedIn && config.Active is not null;

    string LoadKey => $"{config.SessionToken}|{config.ActiveStaticId}";

    /// <summary>Drops everything that belonged to the previous static or sign-in.</summary>
    void ResetState()
    {
        me = null; grid = null; window = null;
        weekData = null; blocks = new();
        upcoming = new();
        error = null; notice = null;
        cancelAskId = null; remindAskId = null; leaveAsk = false;
        all.Reset();
        selection.Clear(); selecting = false; dragging = false;
        confirm.IsOpen = false;
        viewDate = DateTime.Today;
        loadedFor = null;
    }

    /// <summary>
    /// Called by the sign-in and statics windows after the sign-in or the static list changed. Reloads only when the
    /// sign-in or the active static is different from what is shown (so unsaved grid edits survive a harmless refresh).
    /// </summary>
    public void SessionChanged()
    {
        if (loadedFor == LoadKey || AnyRequestRunning) { if (!config.IsSignedIn) ResetState(); return; }
        ResetState();
        if (IsOpen && CanLoad) StartLoad(full: true);
    }

    /// <summary>Switches to another static. Refused with unsaved grid edits; otherwise drops everything that
    /// belonged to the old static (profile, grid, selection, open questions) and loads the new one.</summary>
    void TrySwitchStatic(long id)
    {
        if (config.KnownStatics.All(s => s.GroupId != id)) return;
        if (id == config.ActiveStaticId)
        {
            // Already the active static: only (re)load when nothing is showing, e.g. right after leaving another static.
            if (grid is null && !load.IsRunning && CanLoad) StartLoad(full: true);
            return;
        }
        if (grid is { IsDirty: true })
        {
            error = "Unsaved changes. Save or Refresh to discard.";
            return;
        }
        config.ActiveStaticId = id;
        config.Save();
        ResetState();
        StartLoad(full: true);
    }

    /// <summary>Opens "All calendars". Refused with unsaved grid edits, like switching static.</summary>
    void SelectAll()
    {
        if (grid is { IsDirty: true })
        {
            error = "Unsaved changes. Save or Refresh to discard.";
            return;
        }
        error = null;
        showAll = true;
        all.Load(thisWeek: true);
    }

    /// <summary>The left column: All calendars, each joined static (a crown marks the ones I lead), Join and Refresh.</summary>
    void DrawNav()
    {
        var locked = AnyRequestRunning;
        if (locked) ImGui.BeginDisabled();

        if (ImGui.Selectable("All calendars##navall", showAll)) SelectAll();
        ImGui.Separator();
        for (var i = 0; i < config.KnownStatics.Count; i++)
        {
            var s = config.KnownStatics[i];
            ImGui.ColorButton($"##dot{s.GroupId}", Ui.StaticColor(i), ImGuiColorEditFlags.NoTooltip, new Vector2(10, 10));
            ImGui.SameLine();
            if (ImGui.Selectable($"{Configuration.Label(s)}##nav{s.GroupId}", !showAll && s.GroupId == config.ActiveStaticId))
            {
                showAll = false;
                TrySwitchStatic(s.GroupId);
            }
            if (s.IsLeader)
            {
                ImGui.SameLine(ImGui.GetWindowWidth() - 32);
                Ui.Crown("You lead this static");
            }
        }
        ImGui.Separator();
        if (ImGui.Button("Join a static")) openStatics();
        if (ImGui.Button("Refresh list"))
        {
            error = null;
            refreshToken = config.SessionToken;
            staticsRefresh.TryStart(api.GetStaticsAsync);
        }

        if (locked) ImGui.EndDisabled();
    }

    /// <summary>True while a raid is being posted or cancelled: Confirm and Cancel stay disabled.</summary>
    bool RaidBusy => cancel.IsRunning || remind.IsRunning || confirm.IsBusy;

    void OnReminded(ApiResult<RaidResponse> r)
    {
        if (!r.Ok) { error = config.Describe(r.Error!); return; }
        error = null;
        notice = "Reminder sent." + DmFailedText(r.Value!);
    }

    /// <summary>A toggle answer carries my updated profile: replacing the cached one keeps the confirm warning right.</summary>
    void OnNotifySaved(ApiResult<MeResponse> r)
    {
        if (!r.Ok) { error = config.Describe(r.Error!); return; } // the boxes show the cached (server) values again
        error = null;
        me = r.Value;
    }

    // ---- leader actions ------------------------------------------------------------------------

    static string DmFailedText(RaidResponse r) =>
        r.DmFailed.Count == 0 ? "" : $" Couldn't DM: {string.Join(", ", r.DmFailed)} (DMs from this server are off).";

    void OnRaidPosted(RaidResponse r)
    {
        notice = "Raid posted." + DmFailedText(r);
        selection.Clear();
        StartUpcomingReload();
        ReloadWeekForBlocks();
    }

    /// <summary>A confirmed or cancelled raid changes which blocks may be suggested: fetch the week again, unless
    /// that would throw away unsaved grid edits (then the blocks update on the next Save or Refresh).</summary>
    void ReloadWeekForBlocks()
    {
        if (grid is { IsDirty: true }) return;
        StartLoad(full: false);
    }

    void StartUpcomingReload()
    {
        var now = TimeSlots.NowSlot(DateTimeOffset.UtcNow);
        upcomingReload.TryStart(() => api.GetWeekAsync(now, now + 336));
    }

    void OnCancelled(ApiResult<RaidResponse> r)
    {
        if (!r.Ok) { error = config.Describe(r.Error!); return; }
        error = null;
        notice = "Raid cancelled." + DmFailedText(r.Value!);
        StartUpcomingReload();
        ReloadWeekForBlocks();
    }

    void OnUpcomingReloaded(ApiResult<WeekData> r)
    {
        if (!r.Ok) { error = config.Describe(r.Error!); return; }
        upcoming = UpcomingRaids.Filter(r.Value!.Raids, TimeSlots.NowSlot(DateTimeOffset.UtcNow)).ToList();
    }

    public override void OnOpen()
    {
        // Closing the window must not throw away edits: keep the grid as it is and let the user Save or Refresh.
        if (grid is { IsDirty: true })
        {
            error = "You have unsaved changes. Save, or press Refresh to discard them.";
            return;
        }
        // A load that finished while the window was closed is applied first, so the new load can start.
        if (load.TryTake(out var stale) && stale is not null) OnLoaded(stale);
        viewDate = DateTime.Today;
        if (CanLoad) StartLoad(full: true);
        if (showAll) all.Load(thisWeek: true);
    }

    // ---- loading -------------------------------------------------------------------------------

    void StartLoad(bool full)
    {
        if (full) loadedFor = LoadKey;
        var h = new VisibleHours(Math.Clamp(config.VisibleStartHour, 0, 23), Math.Clamp(config.VisibleEndHour, 0, 23));
        var w = WeekWindow.For(viewDate, Local, h.OverflowHours);
        load.TryStart(() => LoadAsync(w, h, full));
    }

    async Task<LoadResult> LoadAsync(WeekWindow w, VisibleHours h, bool full)
    {
        var now = TimeSlots.NowSlot(DateTimeOffset.UtcNow);
        ApiResult<MeResponse>? meResult = full ? await api.GetMeAsync() : null;
        if (meResult is { Ok: false }) return new LoadResult(meResult, null, null, w, h, now); // e.g. bad key: stop here

        var week = await api.GetWeekAsync(w.From, w.To);
        // "Upcoming" ignores the week being viewed: always from now, 2 weeks ahead.
        var up = full && week.Ok ? await api.GetWeekAsync(now, now + 336) : null;
        return new LoadResult(meResult, week, up, w, h, now);
    }

    void OnLoaded(LoadResult r)
    {
        if (r.Me is { Ok: false } meFail) { error = config.Describe(meFail.Error!); return; }
        if (r.Week is { Ok: false } weekFail) { error = config.Describe(weekFail.Error!); return; }
        error = null;
        selection.Clear(); // a selection from the previous grid does not apply to this one
        selecting = false;
        dragging = false;
        if (r.Me is { Ok: true }) me = r.Me.Value;
        hours = r.Hours;
        window = r.Window;
        grid = new WeekGrid(r.Window, r.Hours, Local, r.Week!.Value!);
        weekData = r.Week.Value;
        RecomputeBlocks();
        if (r.Upcoming is { Ok: true })
            upcoming = UpcomingRaids.Filter(r.Upcoming.Value!.Raids, r.NowSlot).ToList();
        else if (r.Upcoming is { Ok: false } upFail)
            error = config.Describe(upFail.Error!);
    }

    void OnSaved(ApiResult<bool> r)
    {
        if (r.Ok)
        {
            grid?.MarkSaved();
            error = null;
            StartLoad(full: false); // the best blocks are computed from the server's data, so fetch it again
        }
        else error = config.Describe(r.Error!);
    }

    void OnStaticsRefreshed(ApiResult<StaticsResponse> r)
    {
        if (!config.IsSignedIn || refreshToken != config.SessionToken) return; // answered for a sign-in that is gone
        if (!r.Ok) { error = config.Describe(r.Error!); return; }
        error = null;
        config.SetStatics(r.Value!.Statics); // keeps the joined ones, with who I lead
    }

    void OnLeft(ApiResult<bool> r)
    {
        if (!r.Ok) { error = config.Describe(r.Error!); return; }
        config.Forget(leavingId);
        ResetState();
        notice = "You left the static.";
        showAll = config.KnownStatics.Count > 0;
        if (showAll) all.Load(thisWeek: true);
    }

    void RecomputeBlocks()
    {
        blocks = weekData is null
            ? new()
            : BestBlocks.Find(weekData, TimeSlots.NowSlot(DateTimeOffset.UtcNow), Local,
                Math.Clamp(config.RaidLengthHours, 1, 5), Math.Clamp(config.RaidDaysPerWeek, 1, 4)).ToList();
    }

    void OnCopied(CopyResult r)
    {
        if (!r.Previous.Ok) { error = config.Describe(r.Previous.Error!); return; }
        if (grid is null) return;
        var previousGrid = new WeekGrid(r.PreviousWindow, hours, Local, r.Previous.Value!);
        grid.CopyFrom(previousGrid);
        error = null;
    }

    // ---- drawing -------------------------------------------------------------------------------

    public override void Draw()
    {
        // Pick up any finished requests (never blocks).
        if (load.TryTake(out var loaded) && loaded is not null) OnLoaded(loaded);
        if (save.TryTake(out var saved) && saved is not null) OnSaved(saved);
        if (copy.TryTake(out var copied) && copied is not null) OnCopied(copied);
        if (cancel.TryTake(out var cancelled) && cancelled is not null) OnCancelled(cancelled);
        if (upcomingReload.TryTake(out var reloaded) && reloaded is not null) OnUpcomingReloaded(reloaded);
        if (remind.TryTake(out var reminded) && reminded is not null) OnReminded(reminded);
        if (notifySave.TryTake(out var notified) && notified is not null) OnNotifySaved(notified);
        if (staticsRefresh.TryTake(out var refreshed) && refreshed is not null) OnStaticsRefreshed(refreshed);
        if (leave.TryTake(out var left) && left is not null) OnLeft(left);
        if (!ImGui.IsMouseDown(ImGuiMouseButton.Left)) { dragging = false; selecting = false; }

        // The sign-in or active static changed under what is on screen (a 403 dropped the static, a sign-out, the
        // statics window): throw the old grid away BEFORE anything can be saved, or it would be sent to the new static.
        if (loadedFor is not null && loadedFor != LoadKey && !AnyRequestRunning)
        {
            ResetState();
            if (CanLoad && IsOpen) StartLoad(full: true);
        }

        if (error is not null) Ui.ColoredText(Red, error);
        if (notice is not null) Ui.ColoredText(new Vector4(0.5f, 1f, 0.5f, 1f), notice);

        if (!config.IsSignedIn)
        {
            showAll = false;
            ImGui.TextUnformatted("Sign in with Discord to see your statics.");
            if (ImGui.Button("Sign in with Discord")) openSignIn();
            return;
        }
        if (config.Active is null)
        {
            showAll = false;
            ImGui.TextUnformatted("You are not in a static yet.");
            if (ImGui.Button("Join a static")) openStatics();
            return;
        }

        // Two columns: the statics on the left, the calendar on the right.
        ImGui.BeginChild("nav", new Vector2(190, 0), true);
        DrawNav();
        ImGui.EndChild();
        ImGui.SameLine();
        ImGui.BeginChild("content", Vector2.Zero);
        if (showAll) all.Draw();
        else DrawStaticView();
        ImGui.EndChild();
    }

    /// <summary>One static: my availability grid, best raid blocks, leader controls, upcoming raids, the raiders.</summary>
    void DrawStaticView()
    {
        DrawToolbar();
        DrawMyNotifications();
        if (grid is null || window is null)
        {
            ImGui.TextUnformatted(load.IsRunning ? "Loading..." : "Nothing loaded. Press Refresh.");
            return;
        }
        DrawGrid(grid, window);
        DrawFooter(grid);
        DrawLeaderControls(grid);
        DrawBestBlocks(grid);
        DrawUpcoming();
        DrawRoster();
        DrawLeave();
    }

    void DrawToolbar()
    {
        var busy = Busy;
        if (busy) ImGui.BeginDisabled();
        if (ImGui.Button("<")) ChangeWeek(-7);
        ImGui.SameLine();
        if (ImGui.Button(">")) ChangeWeek(7);
        ImGui.SameLine();
        if (ImGui.Button("Refresh")) { error = null; StartLoad(full: true); }
        if (busy) ImGui.EndDisabled();

        ImGui.SameLine();
        var monday = window?.MondayLocal ?? viewDate;
        ImGui.TextUnformatted($"{(me is null ? "Raid Scheduler" : me.DisplayName)}  |  Week of {monday:MMM d}" + (load.IsRunning ? "  (loading...)" : ""));
    }

    /// <summary>My own channel-ping and DM preferences. One request per change; boxes are locked while it runs.</summary>
    void DrawMyNotifications()
    {
        if (me is null || !ImGui.CollapsingHeader("My notifications")) return;

        var locked = notifySave.IsRunning || load.IsRunning;
        if (locked) ImGui.BeginDisabled();
        var channel = me.NotifyChannel;
        var dm = me.NotifyDm;
        if (ImGui.Checkbox("Ping me in the channel when a raid is posted", ref channel))
            notifySave.TryStart(() => api.SetNotifyAsync(channel, null));
        if (ImGui.Checkbox("DM me about raids", ref dm))
            notifySave.TryStart(() => api.SetNotifyAsync(null, dm));
        if (locked) ImGui.EndDisabled();
    }

    void ChangeWeek(int days)
    {
        if (grid is { IsDirty: true })
        {
            error = "Unsaved changes. Save or Refresh to discard.";
            return;
        }
        viewDate = (window?.MondayLocal ?? viewDate).AddDays(days);
        error = null;
        StartLoad(full: false);
    }

    void DrawGrid(WeekGrid g, WeekWindow w)
    {
        var busy = Busy;
        var cellSize = new Vector2(70, 24);
        if (!ImGui.BeginTable("weekgrid", WeekGrid.Days + 1, ImGuiTableFlags.SizingFixedFit | ImGuiTableFlags.Borders)) return;

        ImGui.TableSetupColumn("");
        for (int d = 0; d < WeekGrid.Days; d++) ImGui.TableSetupColumn(w.MondayLocal.AddDays(d).ToString("ddd d"));
        ImGui.TableHeadersRow();

        for (int r = 0; r < g.RowCount; r++)
        {
            ImGui.TableNextRow();
            ImGui.TableSetColumnIndex(0);
            ImGui.TextUnformatted($"{hours.Rows[r]:00}:00");
            for (int d = 0; d < WeekGrid.Days; d++)
            {
                ImGui.TableSetColumnIndex(d + 1);
                DrawCell(g, d, r, cellSize, busy);
            }
        }
        ImGui.EndTable();
    }

    void DrawCell(WeekGrid g, int d, int r, Vector2 size, bool busy)
    {
        var free = g.FreeCount(d, r);
        var total = Math.Max(g.MemberCount, 1);
        var mine = g.IsMine(d, r);

        // Greyer with fewer people free, greener with more, full green when everyone is.
        var t = (float)free / total;
        var colour = free == g.MemberCount && free > 0
            ? new Vector4(0.10f, 0.80f, 0.25f, 1f)
            : new Vector4(0.25f - 0.10f * t, 0.25f + 0.40f * t, 0.25f - 0.05f * t, 1f);
        ImGui.PushStyleColor(ImGuiCol.Button, colour);
        ImGui.PushStyleColor(ImGuiCol.ButtonHovered, colour * 1.15f);
        ImGui.PushStyleColor(ImGuiCol.ButtonActive, colour * 1.3f);
        // A white border marks the cells I am free in; a yellow one marks the leader's selection.
        var selected = selection.Contains(d, r);
        var border = selected ? new Vector4(1f, 0.85f, 0.1f, 1f) : new Vector4(1f, 1f, 1f, mine ? 1f : 0f);
        ImGui.PushStyleColor(ImGuiCol.Border, border);
        ImGui.PushStyleVar(ImGuiStyleVar.FrameBorderSize, selected || mine ? 2f : 0f);

        ImGui.Button($"{free}/{g.MemberCount}##c{d}_{r}", size);

        ImGui.PopStyleVar();
        ImGui.PopStyleColor(4);

        // Leaders see who is missing when hovering a cell.
        if (IsLeader && !dragging && !selecting && ImGui.IsItemHovered())
        {
            var missing = g.MissingNames(d, r);
            Ui.Tooltip(missing.Count == 0 ? "Everyone is free" : "Missing: " + string.Join(", ", missing));
        }

        if (busy) return; // no edits while a request is running

        var hovering = ImGui.IsMouseHoveringRect(ImGui.GetItemRectMin(), ImGui.GetItemRectMax());
        if (ImGui.IsItemClicked(ImGuiMouseButton.Left))
        {
            if (IsLeader && ImGui.GetIO().KeyShift)
            {
                // Shift-click starts selecting a range of hours in this column.
                selection.Start(d, r);
                selecting = true;
            }
            else
            {
                // Click toggles; dragging then paints with the first cell's new state.
                selection.Clear();
                dragValue = g.Toggle(d, r);
                dragging = true;
            }
        }
        else if (selecting && hovering)
        {
            selection.Extend(d, r);
        }
        else if (dragging && hovering)
        {
            g.SetCell(d, r, dragValue);
        }
    }

    void DrawFooter(WeekGrid g)
    {
        var busy = Busy;
        if (busy) ImGui.BeginDisabled();

        if (ImGui.Button("Copy last week") && window is not null)
        {
            var previous = WeekWindow.For(window.MondayLocal.AddDays(-7), Local, hours.OverflowHours);
            copy.TryStart(async () => new CopyResult(await api.GetWeekAsync(previous.From, previous.To), previous));
        }
        ImGui.SameLine();
        if (ImGui.Button("Save") && window is not null)
        {
            // Sends every slot of mine in the window, hidden hours included.
            var w = window;
            var slots = g.SlotsToSave();
            save.TryStart(() => api.PutAvailabilityAsync(w.From, w.To, slots));
        }

        if (busy) ImGui.EndDisabled();
        if (g.IsDirty)
        {
            ImGui.SameLine();
            ImGui.TextUnformatted("(unsaved changes)");
        }
    }

    /// <summary>Leader only: shows the shift-drag selection and opens the confirm dialog.</summary>
    void DrawLeaderControls(WeekGrid g)
    {
        if (!IsLeader || selecting) return;

        var status = selection.TryGetRange(g, out var start, out var end);
        if (status == SelectionStatus.None) return; // nothing selected, or it no longer fits this grid
        ImGui.Separator();
        if (status == SelectionStatus.TooLong)
        {
            Ui.ColoredText(Red, "A raid can be at most 12 hours. Shift-drag a shorter range.");
            ImGui.SameLine();
            if (ImGui.Button("Clear selection")) selection.Clear();
            return;
        }
        var s = TimeSlots.ToLocal(start, Local);
        var e = TimeSlots.ToLocal(end, Local);
        ImGui.TextUnformatted($"Selected: {s:ddd MMM d, HH:mm} to {e:HH:mm} ({end - start}h)");
        ImGui.SameLine();

        var busy = Busy || RaidBusy;
        if (busy) ImGui.BeginDisabled();
        if (ImGui.Button("Confirm raid") && me is not null) confirm.Open(start, end, me);
        if (busy) ImGui.EndDisabled();
        ImGui.SameLine();
        if (ImGui.Button("Clear selection")) selection.Clear();
    }

    /// <summary>Plus and minus for a small whole number. Returns true when it changed.</summary>
    static bool Stepper(string label, string id, ref int value, int min, int max)
    {
        var changed = false;
        ImGui.TextUnformatted(label);
        ImGui.SameLine();
        if (ImGui.SmallButton($"-##{id}") && value > min) { value--; changed = true; }
        ImGui.SameLine();
        ImGui.TextUnformatted(value.ToString());
        ImGui.SameLine();
        if (ImGui.SmallButton($"+##{id}") && value < max) { value++; changed = true; }
        return changed;
    }

    /// <summary>
    /// The best block of hours on each of the best days, from the saved availability. Leaders can confirm one: the
    /// confirm dialog opens with that start and end. Members just see them.
    /// </summary>
    void DrawBestBlocks(WeekGrid g)
    {
        ImGui.Separator();
        ImGui.TextUnformatted("Best raid blocks this week");

        var length = Math.Clamp(config.RaidLengthHours, 1, 5);
        var days = Math.Clamp(config.RaidDaysPerWeek, 1, 4);
        var changed = Stepper("Raid length (hours)", "len", ref length, 1, 5);
        ImGui.SameLine();
        changed |= Stepper("   Raid days per week", "days", ref days, 1, 4);
        if (changed)
        {
            config.RaidLengthHours = length;
            config.RaidDaysPerWeek = days;
            config.Save();
            RecomputeBlocks();
        }
        if (g.IsDirty) ImGui.TextDisabled("Save to include your changes.");

        if (blocks.Count == 0)
        {
            ImGui.TextDisabled("No block yet where raiders are free for the whole raid.");
            return;
        }

        var busy = Busy || RaidBusy;
        foreach (var b in blocks)
        {
            var s = TimeSlots.ToLocal(b.StartSlot, Local);
            var e = TimeSlots.ToLocal(b.EndSlot, Local);
            ImGui.TextUnformatted($"{s:ddd MMM d, HH:mm} to {e:HH:mm}");
            ImGui.SameLine();
            Ui.ColoredText(b.FreeAllBlock == b.MemberCount ? new Vector4(0.5f, 1f, 0.5f, 1f) : new Vector4(0.8f, 0.8f, 0.8f, 1f),
                $"{b.FreeAllBlock} of {b.MemberCount} free the whole block");
            if (!IsLeader || me is null) continue;
            ImGui.SameLine();
            if (busy) ImGui.BeginDisabled();
            if (ImGui.Button($"Confirm##blk{b.StartSlot}")) confirm.Open(b.StartSlot, b.EndSlot, me);
            if (busy) ImGui.EndDisabled();
        }
        if (!IsLeader) ImGui.TextDisabled("Only the leader can confirm raids.");
    }

    /// <summary>Everyone in the static. The crown comes from a cached flag that can lag a little; it is display only.</summary>
    void DrawRoster()
    {
        if (weekData is null) return;
        ImGui.Separator();
        ImGui.TextUnformatted("Raiders");
        if (!ImGui.BeginTable("roster", 2, ImGuiTableFlags.SizingStretchSame)) return;
        foreach (var m in weekData.Members)
        {
            ImGui.TableNextColumn();
            ImGui.TextUnformatted(m.DisplayName);
            if (m.IsLeader || (m.Id == weekData.Me && IsLeader)) { ImGui.SameLine(); Ui.Crown("Leader"); }
            if (m.Id == weekData.Me) { ImGui.SameLine(); ImGui.TextDisabled("(you)"); }
        }
        ImGui.EndTable();
    }

    /// <summary>Members can leave a static (leaders keep the Discord role, so they are not offered it). Two steps.</summary>
    void DrawLeave()
    {
        if (IsLeader || me is null || config.Active is not { } active) return;
        ImGui.Separator();
        var busy = AnyRequestRunning;
        if (busy) ImGui.BeginDisabled();
        if (!leaveAsk)
        {
            if (ImGui.Button("Leave static")) leaveAsk = true;
        }
        else
        {
            ImGui.PushTextWrapPos(0);
            ImGui.TextUnformatted($"Leave {Configuration.Label(active)}? Your availability there is deleted and rejoining starts empty.");
            ImGui.PopTextWrapPos();
            if (ImGui.Button("Yes, leave"))
            {
                leaveAsk = false;
                leavingId = active.GroupId;
                var id = leavingId;
                leave.TryStart(() => api.LeaveStaticAsync(id));
            }
            ImGui.SameLine();
            if (ImGui.Button("No##leaveno")) leaveAsk = false;
        }
        if (busy) ImGui.EndDisabled();
    }

    /// <summary>Confirmed raids that haven't ended, independent of the week being viewed. Leaders can cancel.</summary>
    void DrawUpcoming()
    {
        ImGui.Separator();
        ImGui.TextUnformatted("Upcoming raids");
        if (upcoming.Count == 0) ImGui.TextDisabled("None booked.");

        foreach (var raid in upcoming)
        {
            var s = TimeSlots.ToLocal(raid.StartSlot, Local);
            var e = TimeSlots.ToLocal(raid.EndSlot, Local);
            var what = string.Join(" - ", new[] { raid.DutyName, raid.Title }.Where(x => !string.IsNullOrWhiteSpace(x)));
            ImGui.TextUnformatted($"{s:ddd MMM d, HH:mm}-{e:HH:mm}  {what}");
            if (!IsLeader) continue;

            ImGui.SameLine();
            var busy = RaidBusy;
            if (busy) ImGui.BeginDisabled();
            if (cancelAskId == raid.Id)
            {
                ImGui.TextUnformatted("Cancel this raid?");
                ImGui.SameLine();
                if (ImGui.Button($"Yes##y{raid.Id}"))
                {
                    var id = raid.Id;
                    cancelAskId = null;
                    cancel.TryStart(() => api.CancelRaidAsync(id));
                }
                ImGui.SameLine();
                if (ImGui.Button($"No##n{raid.Id}")) cancelAskId = null;
            }
            else if (remindAskId == raid.Id)
            {
                ImGui.TextUnformatted($"Remind {me!.MemberCount} members?");
                ImGui.SameLine();
                if (ImGui.Button($"Yes##ry{raid.Id}"))
                {
                    var id = raid.Id;
                    remindAskId = null;
                    remind.TryStart(() => api.RemindRaidAsync(id));
                }
                ImGui.SameLine();
                if (ImGui.Button($"No##rn{raid.Id}")) remindAskId = null;
            }
            else
            {
                if (ImGui.Button($"Remind##r{raid.Id}")) { remindAskId = raid.Id; cancelAskId = null; }
                ImGui.SameLine();
                if (ImGui.Button($"Cancel##c{raid.Id}")) { cancelAskId = raid.Id; remindAskId = null; }
            }
            if (busy) ImGui.EndDisabled();
        }
    }
}
