import Foundation

enum EventKind: Int {
    case created = 0
    case updated = 1
    case deleted = 2
}

struct EventEnvelope: Codable {
    var eventId: String
    var kind: EventKind
    var payload: String
    var traceId: String?

    enum CodingKeys: String, CodingKey {
        case eventId = "event_id"
        case kind
        case payload
        case traceId = "trace_id"
    }
}
