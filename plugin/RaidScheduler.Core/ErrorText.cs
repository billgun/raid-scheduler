namespace RaidScheduler.Core;

public static class ErrorText
{
    /// <summary>The line shown to the user for an API error. Only a rejected key needs more than the message itself.</summary>
    public static string Describe(ApiError e) =>
        e.Code == "unauthorized" ? "That key isn't valid. Run /register again in Discord." : e.Message;
}
