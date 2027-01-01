<?php
declare(strict_types=1);

enum EventKind: int {
    case Created = 0;
    case Updated = 1;
    case Deleted = 2;
}

final class EventEnvelope {
    public function __construct(
        public string $eventId,
        public EventKind $kind,
        public string $payload,
        public ?string $traceId = null,
    ) {}

    /** @return array<string,mixed> */
    public function toJson(): array {
        $out = [
            'event_id' => $this->eventId,
            'kind' => $this->kind->value,
            'payload' => $this->payload,
        ];
        if ($this->traceId !== null) {
            $out['trace_id'] = $this->traceId;
        }
        return $out;
    }
}
