using System.Numerics;
using Dalamud.Bindings.ImGui;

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
}
