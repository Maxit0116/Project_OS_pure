namespace Contracts;

public enum EventKind
{
    Created = 0,
    Updated = 1,
    Deleted = 2,
}

public sealed class EventEnvelope
{
    public required string EventId { get; init; }
    public required EventKind Kind { get; init; }
    public required string Payload { get; init; }
    // BUG: TraceId marked required
    public required string TraceId { get; init; }

    public Dictionary<string, object?> ToJson() => new()
    {
        ["event_id"] = EventId,
        ["kind"] = (int)Kind,
        ["trace_id"] = TraceId,
        ["payload"] = Payload,
    };
}
