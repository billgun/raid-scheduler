using Dalamud.Plugin.Services;
using Lumina.Excel.Sheets;
using RaidScheduler.Core;

namespace RaidScheduler;

/// <summary>
/// Raid-type duties from the game's own ContentFinderCondition sheet (local data, no network, client language).
/// Built once on first use and cached. Newest first.
/// </summary>
public sealed class DutyList
{
    // ContentType row ids, read from this game client's ContentType sheet:
    //   4 = Trials (includes Extreme and Unreal), 5 = Raids (includes Savage),
    //   28 = Ultimate Raids, 37 = Chaotic Alliance Raid.
    static readonly HashSet<uint> RaidContentTypes = new() { 4, 5, 28, 37 };

    readonly IDataManager data;
    IReadOnlyList<DutyEntry>? cached;

    public DutyList(IDataManager data) => this.data = data;

    public IReadOnlyList<DutyEntry> Get() => cached ??= Build();

    IReadOnlyList<DutyEntry> Build()
    {
        var sheet = data.GetExcelSheet<ContentFinderCondition>();
        if (sheet is null) return Array.Empty<DutyEntry>();
        return sheet
            .Where(r => r.RowId != 0 && RaidContentTypes.Contains(r.ContentType.RowId))
            .Select(r => (r.RowId, Name: r.Name.ToString()))
            .Where(x => x.Name.Length > 0)
            .OrderByDescending(x => x.RowId)
            .Select(x => new DutyEntry(x.RowId, char.ToUpperInvariant(x.Name[0]) + x.Name[1..])) // game names start lower case ("the Unmaking")
            .ToList();
    }
}
