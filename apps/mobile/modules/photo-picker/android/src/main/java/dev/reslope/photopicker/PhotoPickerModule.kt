package dev.reslope.photopicker

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Android's own list of photos. It runs outside the app, which gets the chosen ones and needs no permission. */
class PhotoPickerModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private lateinit var list: AppContextActivityResultLauncher<Int, List<Uri>>

  override fun definition() = ModuleDefinition {
    Name("PhotoPicker")

    RegisterActivityContracts { list = registerForActivityResult(Photos) }

    // Up to `most` photos, each written anew into `folder`. Null stands for one that cannot be read. Empty if the person takes none.
    AsyncFunction("choose") Coroutine { most: Int, folder: Uri ->
      // An old Android without that list opens its files instead, which know no limit.
      val photos = list.launch(most).take(most)
      withContext(Dispatchers.IO) { photos.map { write(it, File(folder.path!!)) } }
    }
  }

  private fun write(photo: Uri, folder: File): Map<String, Any>? = try {
    val (bytes, type) = remake(photo)
    val file = File(folder, UUID.randomUUID().toString())
    file.writeBytes(bytes)
    mapOf("file" to file.name, "size" to bytes.size, "type" to type)
  } catch (_: Exception) { null } catch (_: OutOfMemoryError) { null }

  /** The photo drawn anew, upright. Only its pixels go into the new file: no place, time or camera. */
  private fun remake(photo: Uri): Pair<ByteArray, String> {
    val picture = if (Build.VERSION.SDK_INT >= 28) draw(photo) else drawOld(photo)
    if (context.contentResolver.getType(photo) == "image/png") encode(picture, Bitmap.CompressFormat.PNG, 100).takeIf { it.size <= MOST_BYTES }?.let { return it to "image/png" }
    // A JPEG has nothing to see through.
    val page = if (!picture.hasAlpha()) picture else Bitmap.createBitmap(picture.width, picture.height, Bitmap.Config.ARGB_8888).also { Canvas(it).run { drawColor(Color.WHITE); drawBitmap(picture, 0f, 0f, null) } }
    return (90 downTo 10 step 10).firstNotNullOf { quality -> encode(page, Bitmap.CompressFormat.JPEG, quality).takeIf { it.size <= MOST_BYTES } } to "image/jpeg"
  }

  private fun encode(picture: Bitmap, format: Bitmap.CompressFormat, quality: Int) = ByteArrayOutputStream().also { check(picture.compress(format, quality, it)) }.toByteArray()

  @androidx.annotation.RequiresApi(28)
  private fun draw(photo: Uri) = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, photo)) { decoder, about, _ ->
    // The one in the graphics memory cannot be drawn on a page.
    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    decoder.setTargetSampleSize(shrink(about.size.width, about.size.height))
  }

  /** Android 7 and 8 do not turn a photo by themselves. */
  private fun drawOld(photo: Uri): Bitmap {
    val open = { context.contentResolver.openInputStream(photo)!! }
    val how = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    open().use { BitmapFactory.decodeStream(it, null, how) }
    how.inSampleSize = shrink(how.outWidth, how.outHeight)
    how.inJustDecodeBounds = false
    val picture = open().use { BitmapFactory.decodeStream(it, null, how)!! }
    val turn = upright(open().use { ExifInterface(it) }.getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)) ?: return picture
    // Moves the result back to 0,0 by itself.
    return Bitmap.createBitmap(picture, 0, 0, picture.width, picture.height, Matrix().apply { setValues(turn) }, true)
  }
}

private object Photos : AppContextActivityResultContract<Int, List<Uri>> {
  override fun createIntent(context: Context, input: Int): Intent {
    val images = PickVisualMediaRequest(PickVisualMedia.ImageOnly)
    return if (input > 1) PickMultipleVisualMedia(input).createIntent(context, images) else PickVisualMedia().createIntent(context, images)
  }

  override fun parseResult(input: Int, resultCode: Int, intent: Intent?): List<Uri> =
    if (input > 1) PickMultipleVisualMedia(input).parseResult(resultCode, intent) else listOfNotNull(PickVisualMedia().parseResult(resultCode, intent))
}
