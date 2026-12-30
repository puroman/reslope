import Foundation
import AppIntents
internal import AppleShortcuts

// App target only. OpenIntent brings this process to the foreground.
struct OpenArtifact: OpenIntent {
  static var title: LocalizedStringResource = "Open Artifact"
  static var authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
  static var openAppWhenRun: Bool = true

  @Parameter(title: "Artifact") var target: ArtifactEntity
  static var parameterSummary: some ParameterSummary {
    Summary("Open \(\.$target)")
  }

  @MainActor
  func perform() async throws -> some IntentResult {
    ShortcutInbox.shared.open(target.id)
    return .result()
  }
}
