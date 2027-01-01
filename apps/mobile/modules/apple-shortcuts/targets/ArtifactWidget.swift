import Foundation
import AppIntents
import SwiftUI
import WidgetKit

struct ChooseArtifacts: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Choose Artifacts"
  @Parameter(title: "Artifact") var first: ArtifactEntity?
  @Parameter(title: "Second Favorite") var second: ArtifactEntity?
  @Parameter(title: "Third Favorite") var third: ArtifactEntity?

  static var parameterSummary: some ParameterSummary {
    When(widgetFamily: .equalTo, .systemSmall) {
      Summary { \.$first }
    } otherwise: {
      Summary {
        \.$first
        \.$second
        \.$third
      }
    }
  }
}

struct ArtifactEntry: TimelineEntry {
  let date = Date()
  let choices: [ShortcutRecord]
}

struct ArtifactProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> ArtifactEntry { ArtifactEntry(choices: []) }

  func snapshot(for configuration: ChooseArtifacts, in context: Context) async -> ArtifactEntry {
    guard !context.isPreview else { return placeholder(in: context) }
    let selected = context.family == .systemSmall ? [configuration.first] : [configuration.first, configuration.second, configuration.third]
    // A saved configuration can outlive a choice. Never render its cached label or
    // substitute an unrelated artifact when the current choice is missing.
    let current = ShortcutStore.current?.all() ?? []
    var seen = Set<String>()
    let choices = selected.compactMap { item -> ShortcutRecord? in
      guard let id = item?.id, seen.insert(id).inserted else { return nil }
      return current.first { $0.id == id }
    }
    return ArtifactEntry(choices: choices)
  }

  func timeline(for configuration: ChooseArtifacts, in context: Context) async -> Timeline<ArtifactEntry> {
    let entry = await snapshot(for: configuration, in: context)
    // Retry after an unavailable protected container. Edits also request a reload.
    return Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(3600)))
  }
}

struct ArtifactView: View {
  @Environment(\.widgetFamily) var family
  let entry: ArtifactEntry

  private func icon(_ choice: ShortcutRecord) -> some View {
    // As in `packages/contracts/src/launch.ts`.
    let color = choice.icon == "blue" ? Color(red: 0x25 / 255, green: 0x63 / 255, blue: 0xEB / 255)
      : choice.icon == "green" ? Color(red: 0x15 / 255, green: 0x80 / 255, blue: 0x3D / 255) : .primary
    return Image(systemName: choice.symbol).foregroundStyle(color).widgetAccentable()
  }

  var body: some View {
    Group {
      if let first = entry.choices.first {
        if family == .systemSmall {
          VStack(alignment: .leading, spacing: 5) {
            icon(first).font(.largeTitle)
            Spacer()
            Text(verbatim: first.title).font(.headline).lineLimit(2)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .widgetURL(first.url)
        } else {
          VStack(spacing: 0) {
            ForEach(entry.choices, id: \.id) { choice in
              Link(destination: choice.url) {
                HStack {
                  icon(choice).frame(width: 28)
                  Text(verbatim: choice.title).font(.headline).lineLimit(1)
                  Spacer()
                }
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
              }
            }
          }
        }
      } else {
        VStack(spacing: 6) {
          Image(systemName: "square.stack.3d.up.fill").font(.title)
          Text("Edit the widget to choose an artifact.").font(.caption).multilineTextAlignment(.center)
        }
      }
    }
    .privacySensitive()
    .containerBackground(.background, for: .widget)
  }
}

@main
struct ArtifactWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: "ReslopeWidget", intent: ChooseArtifacts.self, provider: ArtifactProvider()) { entry in
      ArtifactView(entry: entry)
    }
    .configurationDisplayName("Reslope")
    .description("Open one artifact or up to three favorites.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}
