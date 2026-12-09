namespace RaidScheduler.Core;

public enum SelectionStatus { None, TooLong, Ok }

/// <summary>
/// The leader's shift-drag selection: a run of rows in one day column. Kept apart from the window so it can be
/// tested, and so a selection that no longer fits the grid (hours changed, new week loaded) is dropped, not drawn.
/// </summary>
public sealed class GridSelection
{
    int day = -1, rowA, rowB;

    public bool Active => day >= 0;

    public void Start(int day, int row) { this.day = day; rowA = rowB = row; }

    /// <summary>Extends to a row of the same day column; dragging into another column is ignored.</summary>
    public void Extend(int day, int row) { if (day == this.day) rowB = row; }

    public void Clear() => day = -1;

    public bool Contains(int d, int r) => day == d && r >= Math.Min(rowA, rowB) && r <= Math.Max(rowA, rowB);

    /// <summary>The raid range for this selection on this grid. A selection that no longer fits the grid is cleared.</summary>
    public SelectionStatus TryGetRange(WeekGrid grid, out long startSlot, out long endSlot)
    {
        startSlot = endSlot = 0;
        if (!Active) return SelectionStatus.None;
        if (day >= WeekGrid.Days || rowA >= grid.RowCount || rowB >= grid.RowCount)
        {
            Clear();
            return SelectionStatus.None;
        }
        return grid.TrySelectRaid(day, rowA, rowB, out startSlot, out endSlot) ? SelectionStatus.Ok : SelectionStatus.TooLong;
    }
}
