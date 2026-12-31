import AppIntents
#if !RESLOPE_WIDGET
internal import AppleShortcuts
#endif

struct ArtifactEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Artifact"
  static var defaultQuery = ArtifactQuery()

  let choice: ShortcutRecord
  var id: String { choice.id }
  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(choice.title)", image: .init(systemName: choice.symbol))
  }
}

struct ArtifactQuery: EntityQuery {
  func suggestedEntities() async throws -> [ArtifactEntity] {
    (ShortcutStore.current?.all() ?? []).map { ArtifactEntity(choice: $0) }
  }

  func entities(for identifiers: [String]) async throws -> [ArtifactEntity] {
    let choices = try await suggestedEntities()
    return identifiers.compactMap { id in choices.first { $0.id == id } }
  }
}
