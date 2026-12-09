using System.Numerics;
using Dalamud.Bindings.ImGui;
using Dalamud.Interface.Windowing;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>
/// The leader's confirm dialog: pick a duty (optional), add a title (optional), post to Discord.
/// The Post button is disabled while the request runs, so a double click sends one raid.
/// </summary>
public sealed class ConfirmDialog : Window
{
    static readonly TimeZoneInfo Local = TimeZoneInfo.Local;
    static readonly Vector4 Red = new(1f, 0.4f, 0.4f, 1f);

    readonly ApiClient api;
    readonly DutyList duties;
    readonly Pending<ApiResult<RaidResponse>> post = new();

    long startSlot, endSlot;
    MeResponse? me;
    string search = "";
    string title = "";
    DutyEntry? selected;
    bool warned;       // the "nobody will be notified" warning has been shown and must be accepted
    string? error;

    /// <summary>Called on the draw thread after a raid was posted.</summary>
    public Action<RaidResponse>? OnPosted { get; set; }

    public bool IsBusy => post.IsRunning;

    public ConfirmDialog(ApiClient api, DutyList duties) : base("Confirm raid###RaidSchedulerConfirm")
    {
        this.api = api;
        this.duties = duties;
        Size = new Vector2(460, 420);
        SizeCondition = ImGuiCond.FirstUseEver;
    }

    public void Open(long startSlot, long endSlot, MeResponse me)
    {
        this.startSlot = startSlot;
        this.endSlot = endSlot;
        this.me = me;
        post.TryTake(out _); // drop any result left from an earlier dialog so it can't show up in this one
        search = "";
        title = "";
        selected = null;
        warned = false;
        error = null;
        IsOpen = true;
    }

    // Not closable (X button or Esc) while a request is running, so its result is always read.
    public override void PreDraw()
    {
        ShowCloseButton = !post.IsRunning;
        RespectCloseHotkey = !post.IsRunning;
    }

    public override void Draw()
    {
        if (post.TryTake(out var result) && result is not null)
        {
            if (result.Ok)
            {
                IsOpen = false;
                OnPosted?.Invoke(result.Value!);
                return;
            }
            error = ErrorText.Describe(result.Error!);
        }

        var start = TimeSlots.ToLocal(startSlot, Local);
        var end = TimeSlots.ToLocal(endSlot, Local);
        ImGui.TextUnformatted($"{start:dddd MMM d, HH:mm} to {end:HH:mm}  ({endSlot - startSlot}h)");
        ImGui.Separator();

        // Duty picker: search box over the cached raid list.
        ImGui.TextUnformatted(selected is null ? "Duty (optional)" : $"Duty: {selected.Name}");
        ImGui.InputTextWithHint("##dutysearch", "Search duties...", ref search, 60);
        if (selected is not null)
        {
            ImGui.SameLine();
            if (ImGui.Button("Clear")) selected = null;
        }
        if (ImGui.BeginListBox("##dutylist", new Vector2(-1, 150)))
        {
            foreach (var d in DutyFilter.Search(duties.Get(), search).Take(60))
                if (ImGui.Selectable($"{d.Name}##d{d.Id}", selected?.Id == d.Id)) selected = d;
            ImGui.EndListBox();
        }

        ImGui.InputTextWithHint("##title", "Title / notes (optional, max 100)", ref title, 100);

        if (me is not null && ConfirmPolicy.NobodyNotified(me.AnnouncePost, me.DmOnCount) && warned)
            Ui.ColoredText(Red, "Nobody will be notified (the channel post is off and nobody has DMs on). Post anyway?");
        if (error is not null) Ui.ColoredText(Red, error);

        var busy = post.IsRunning;
        if (busy) ImGui.BeginDisabled();
        var needsWarning = me is not null && ConfirmPolicy.NobodyNotified(me.AnnouncePost, me.DmOnCount) && !warned;
        if (ImGui.Button(needsWarning ? "Post to Discord" : warned ? "Post anyway" : "Post to Discord"))
        {
            if (needsWarning) warned = true; // first click only shows the warning
            else
            {
                error = null;
                var request = new CreateRaidRequest(
                    startSlot, endSlot,
                    string.IsNullOrWhiteSpace(title) ? null : title.Trim(),
                    selected is null ? null : selected.Id,
                    selected?.Name);
                post.TryStart(() => api.CreateRaidAsync(request));
            }
        }
        if (busy) ImGui.EndDisabled();
        ImGui.SameLine();
        if (busy) ImGui.TextUnformatted("Posting...");
        else if (ImGui.Button("Close")) IsOpen = false;
    }
}
