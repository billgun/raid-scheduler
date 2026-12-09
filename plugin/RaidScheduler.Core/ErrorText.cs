namespace RaidScheduler.Core;

public static class ErrorText
{
    /// <summary>The line shown to the user for an API error. Known codes get fixed wording; the rest keep the message.</summary>
    public static string Describe(ApiError e) => e.Code switch
    {
        "unauthorized" => "You're signed out. Sign in with Discord again.",
        "invalid_code" => "That code is wrong. Check it and try again.",
        "login_expired" => "This sign-in has expired. Start again.",
        "not_a_member" => "You are not a member of this static. Join it from the statics list.",
        "static_required" => "Pick a static first.",
        "missing_role" => "This static needs a role you don't have. Ask a leader for the raider role.",
        "not_in_server" => "You are not in this static's Discord server.",
        "too_many_logins" => "Too many sign-ins are in progress. Try again in a few minutes.",
        _ => e.Message,
    };
}
