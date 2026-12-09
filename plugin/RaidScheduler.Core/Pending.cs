namespace RaidScheduler.Core;

/// <summary>
/// One background request, safe to poll from the ImGui draw loop. The pattern used everywhere in the plugin:
/// a user action calls <see cref="TryStart"/>; every frame <c>Draw</c> calls <see cref="TryTake"/>.
/// Nothing here blocks or awaits, so the game never waits on the network.
/// A finished result must be taken before another request can start, so a second click while one
/// is in flight (or not yet read) is refused. That is what stops a double-clicked Confirm sending two raids.
/// </summary>
public sealed class Pending<T>
{
    Task<T>? task;

    public Exception? LastException { get; private set; }

    /// <summary>True while the request has started but not finished (use it to disable buttons).</summary>
    public bool IsRunning => task is not null && !task.IsCompleted;

    public bool TryStart(Func<Task<T>> start)
    {
        if (task is not null) return false;
        task = Task.Run(start); // Task.Run keeps even the synchronous part off the draw thread
        return true;
    }

    /// <summary>True once, when the request has finished. A failed request gives default and sets LastException.</summary>
    public bool TryTake(out T? result)
    {
        if (task is null || !task.IsCompleted)
        {
            result = default;
            return false;
        }
        var t = task;
        task = null;
        LastException = t.Exception?.GetBaseException();
        result = t.IsCompletedSuccessfully ? t.Result : default;
        return true;
    }
}
