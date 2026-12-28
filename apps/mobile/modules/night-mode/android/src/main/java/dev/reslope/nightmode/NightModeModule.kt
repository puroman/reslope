package dev.reslope.nightmode

import android.app.UiModeManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Tells Android whether this app is light or dark. React Native only changes the open activity. A phone that turns from one side
 * straight to the other gives that the phone's own light or dark again, and says nothing about it. Before Android 12 the system has
 * no such setting, and the page is wrong there after that turn until the next one.
 */
class NightModeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("NightMode")

    // "light", "dark" or "system". Android keeps it for the app and needs no permission for it.
    Function("set") { appearance: String ->
      if (Build.VERSION.SDK_INT >= 31) appContext.reactContext?.getSystemService(UiModeManager::class.java)?.setApplicationNightMode(when (appearance) {
        "dark" -> UiModeManager.MODE_NIGHT_YES
        "light" -> UiModeManager.MODE_NIGHT_NO
        else -> UiModeManager.MODE_NIGHT_AUTO
      })
    }
  }
}
