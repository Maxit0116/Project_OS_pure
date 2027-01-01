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
    public string? TraceId { get; init; }

    public Dictionary<string, object?> ToJson()
    {
        var outDict = new Dictionary<string, object?>
        {
            ["event_id"] = EventId,
            ["kind"] = (int)Kind,
            ["payload"] = Payload,
        };
        if (TraceId is not null)
        {
            outDict["trace_id"] = TraceId;
        }
        return outDict;
    }
}
