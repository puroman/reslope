import ExpoModulesCore

public class BackupModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Backup")

    // The backup leaves out a folder with this mark and everything in it.
    Function("leaveOut") { (folder: URL) in
      var folder = folder
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try folder.setResourceValues(values)
    }
  }
}
