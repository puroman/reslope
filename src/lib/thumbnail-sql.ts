/** A failed render can leave the previous image on disk. Replacing the preview
 * retires its key even when the artifact version itself has not changed. */
export const readyThumbnailSql = `FROM site_thumbnails t LEFT JOIN site_previews p ON p.site_id=t.site_id
  WHERE t.status='ready' AND t.preview_revision=COALESCE(p.revision, 0)`;

/** For a site aliased as s in either directory query. */
export const thumbnailVersionSql = `(SELECT t.version_id || CASE WHEN t.preview_revision>0 THEN '.p' || CAST(t.preview_revision AS TEXT) ELSE '' END
  ${readyThumbnailSql} AND t.site_id=s.id)`;
