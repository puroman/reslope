import ExpoModulesCore
import PhotosUI

/// The iPhone's own list of photos. It runs outside the app, which gets the chosen ones and no right to the others.
public class PhotoPickerModule: Module {
  private var choice: Choice?

  public func definition() -> ModuleDefinition {
    Name("PhotoPicker")

    // Up to `most` photos, each written anew into `folder`. Null stands for one that cannot be read. Empty if the person takes none.
    AsyncFunction("choose") { (most: Int, folder: URL, promise: Promise) in
      guard self.choice == nil, let screen = self.appContext?.utilities?.currentViewController() else {
        return promise.reject("ERR_PHOTO_PICKER", "The list of photos cannot open now")
      }
      // With a photo library in here the system would ask for the right to it.
      var wish = PHPickerConfiguration()
      wish.filter = .images
      wish.selectionLimit = most
      wish.selection = .ordered
      wish.preferredAssetRepresentationMode = .current
      let list = PHPickerViewController(configuration: wish), choice = Choice { photos in
        self.choice = nil
        Task.detached {
          var made: [Any] = []
          // One after the other: each can need a hundred megabytes while it is drawn.
          for photo in photos { made.append(await write(photo, into: folder) ?? NSNull()) }
          promise.resolve(made)
        }
      }
      self.choice = choice
      list.delegate = choice
      list.presentationController?.delegate = choice
      screen.present(list, animated: true)
    }.runOnQueue(.main)
  }
}

/// Hears once what the person has chosen, also if they pull the list down.
private class Choice: NSObject, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  private var done: (([NSItemProvider]) -> Void)?
  init(done: @escaping ([NSItemProvider]) -> Void) { self.done = done }

  private func end(_ photos: [NSItemProvider]) {
    done?(photos)
    done = nil
  }
  func picker(_ list: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    list.dismiss(animated: true)
    end(results.map(\.itemProvider))
  }
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { end([]) }
}

private func write(_ photo: NSItemProvider, into folder: URL) async -> [String: Any]? {
  let type = photo.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .image) == true } ?? UTType.image.identifier
  return await withCheckedContinuation { next in
    // The file is there only until this ends.
    photo.loadFileRepresentation(forTypeIdentifier: type) { file, _ in
      let name = UUID().uuidString
      guard let file, let (bytes, type) = autoreleasepool(invoking: { remake(file) }), (try? bytes.write(to: folder.appendingPathComponent(name))) != nil else { return next.resume(returning: nil) }
      next.resume(returning: ["file": name, "size": bytes.count, "type": type])
    }
  }
}
