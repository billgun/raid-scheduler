using System.Numerics;
using Dalamud.Bindings.ImGui;
using Dalamud.Interface;

namespace RaidScheduler;

/// <summary>
/// Text helpers that never treat user text as a format string. Discord display names and server messages can
/// contain characters like "%s"; the plain TextColored and SetTooltip calls could pass them to a printf-style
/// native function, so these use TextUnformatted instead.
/// </summary>
static class Ui
{
    public static void ColoredText(Vector4 colour, string text)
    {
        ImGui.PushStyleColor(ImGuiCol.Text, colour);
        ImGui.TextUnformatted(text);
        ImGui.PopStyleColor();
    }

    public static void Tooltip(string text)
    {
        ImGui.BeginTooltip();
        ImGui.TextUnformatted(text);
        ImGui.EndTooltip();
    }
    public static readonly Vector4 Gold = new(0.88f, 0.70f, 0.29f, 1f);

    static readonly Vector4[] StaticPalette =
    {
        new(0.37f, 0.82f, 0.75f, 1f), new(0.72f, 0.61f, 1f, 1f), new(1f, 0.62f, 0.48f, 1f),
        new(0.45f, 0.70f, 1f, 1f), new(0.55f, 0.85f, 0.45f, 1f), new(1f, 0.60f, 0.80f, 1f),
    };

    /// <summary>A stable colour per static, by its position in the joined list.</summary>
    public static Vector4 StaticColor(int index) => StaticPalette[((index % StaticPalette.Length) + StaticPalette.Length) % StaticPalette.Length];

    /// <summary>A gold crown icon with a tooltip. The icon font is only pushed for the glyph.</summary>
    public static void Crown(string tooltip)
    {
        ImGui.PushFont(UiBuilder.IconFont);
        ColoredText(Gold, FontAwesomeIcon.Crown.ToIconString());
        ImGui.PopFont();
        if (ImGui.IsItemHovered()) Tooltip(tooltip);
    }
}
