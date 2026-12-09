using System.Numerics;
using Dalamud.Bindings.ImGui;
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

    // Click-drag painting: the first cell's new state is applied to every cell dragged over.
    bool dragging;
    bool dragValue;

    sealed record LoadResult(
        ApiResult<MeResponse>? Me, ApiResult<WeekData>? Week, ApiResult<WeekData>? Upcoming,
        WeekWindow Window, VisibleHours Hours, long NowSlot);

    sealed record CopyResult(ApiResult<WeekData> Previous, WeekWindow PreviousWindow);

    public MainWindow(Configuration config, ApiClient api) : base("Raid Scheduler###RaidSchedulerMain")
    {
        this.config = config;
        this.api = api;
        Size = new Vector2(760, 560);
        SizeCondition = ImGuiCond.FirstUseEver;
    }

    bool Busy => load.IsRunning || save.IsRunning || copy.IsRunning;

    public override void OnOpen()
    {
        viewDate = DateTime.Today;
        StartLoad(full: true);
    }

    // ---- loading -------------------------------------------------------------------------------

    void StartLoad(bool full)
    {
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
        if (r.Me is { Ok: false } meFail) { error = ErrorText.Describe(meFail.Error!); return; }
        if (r.Week is { Ok: false } weekFail) { error = ErrorText.Describe(weekFail.Error!); return; }
        error = null;
        if (r.Me is { Ok: true }) me = r.Me.Value;
        hours = r.Hours;
        window = r.Window;
        grid = new WeekGrid(r.Window, r.Hours, Local, r.Week!.Value!);
        if (r.Upcoming is { Ok: true })
            upcoming = UpcomingRaids.Filter(r.Upcoming.Value!.Raids, r.NowSlot).ToList();
        else if (r.Upcoming is { Ok: false } upFail)
            error = ErrorText.Describe(upFail.Error!);
    }

    void OnSaved(ApiResult<bool> r)
    {
        if (r.Ok) { grid?.MarkSaved(); error = null; }
        else error = ErrorText.Describe(r.Error!);
    }

    void OnCopied(CopyResult r)
    {
        if (!r.Previous.Ok) { error = ErrorText.Describe(r.Previous.Error!); return; }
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
        if (!ImGui.IsMouseDown(ImGuiMouseButton.Left)) dragging = false;

        if (error is not null) ImGui.TextColored(Red, error);

        DrawToolbar();
        if (grid is null || window is null)
        {
            ImGui.TextUnformatted(load.IsRunning ? "Loading..." : "Nothing loaded. Check your settings (/raidsched config), then Refresh.");
            return;
        }
        DrawGrid(grid, window);
        DrawFooter(grid);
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
        // A bright border marks the cells I am free in.
        ImGui.PushStyleColor(ImGuiCol.Border, new Vector4(1f, 1f, 1f, mine ? 1f : 0f));
        ImGui.PushStyleVar(ImGuiStyleVar.FrameBorderSize, mine ? 2f : 0f);

        ImGui.Button($"{free}/{g.MemberCount}##c{d}_{r}", size);

        ImGui.PopStyleVar();
        ImGui.PopStyleColor(4);

        if (busy) return; // no edits while a request is running

        // Click toggles; dragging paints every cell passed over with the first cell's new state.
        if (ImGui.IsItemClicked(ImGuiMouseButton.Left))
        {
            dragValue = g.Toggle(d, r);
            dragging = true;
        }
        else if (dragging && ImGui.IsMouseHoveringRect(ImGui.GetItemRectMin(), ImGui.GetItemRectMax()))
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
}
