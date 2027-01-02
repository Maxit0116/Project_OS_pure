<?php
declare(strict_types=1);

enum EventKind: int {
    case Created = 0;
    case Updated = 2; // BUG: should be 1
    case Deleted = 3; // BUG: should be 2
}

final class EventEnvelope {
    public function __construct(
        public string $eventId,
        public EventKind $kind,
        public string $payload,
        public string $traceId, // BUG: required; should be ?string optional
    ) {}

    /** @return array<string,mixed> */
    public function toJson(): array {
        return [
            'eventId' => $this->eventId, // BUG: should be event_id
            'kind' => $this->kind->value,
            'trace_id' => $this->traceId,
            'payload' => $this->payload,
        ];
    }
}
