"""Writes DS_Store, in which the Finder keeps how a window looks. On a Mac without a disk named Reslope:
uvx --with ds_store==1.3.1 --with mac_alias==2.2.2 python apps/desktop/package/image/layout.py"""
import os
import shutil
import subprocess
import tempfile
from ds_store import DSStore
from mac_alias import Alias, Bookmark

here, disk = os.path.dirname(os.path.abspath(__file__)), "/Volumes/Reslope"
# The Finder finds the picture by the name of its disk.
if os.path.exists(disk):
    raise SystemExit("Eject the disk Reslope first")
bars = ("ShowStatusBar", "ShowToolbar", "ShowTabView", "ShowSidebar", "ContainerShowSidebar", "ShowPathbar", "PreviewPaneVisibility")
with tempfile.TemporaryDirectory() as work:
    files, image = work + "/files", work + "/image.dmg"
    os.mkdir(files)
    shutil.copy(here + "/background.tiff", files + "/.background.tiff")
    subprocess.run(["hdiutil", "create", "-quiet", "-volname", "Reslope", "-srcfolder", files, "-fs", "APFS", "-format", "UDRW", image], check=True)
    subprocess.run(["hdiutil", "attach", "-quiet", "-nobrowse", "-mountpoint", disk, image], check=True)
    try:
        picture = disk + "/.background.tiff"
        with DSStore.open(work + "/DS_Store", "w+") as store:
            store["."]["vSrn"] = ("long", 1)
            # With the title bar.
            store["."]["bwsp"] = {**dict.fromkeys(bars, False), "WindowBounds": "{{240, 240}, {680, 464}}"}
            store["."]["icvl"] = ("type", b"icnv")
            store["."]["icvp"] = {
                "viewOptionsVersion": 1, "arrangeBy": "none", "iconSize": 128.0, "textSize": 13.0, "labelOnBottom": True, "showIconPreview": True, "showItemInfo": False,
                "gridSpacing": 100.0, "gridOffsetX": 0.0, "gridOffsetY": 0.0, "scrollPositionX": 0.0, "scrollPositionY": 0.0,
                "backgroundType": 2, "backgroundColorRed": 1.0, "backgroundColorGreen": 1.0, "backgroundColorBlue": 1.0, "backgroundImageAlias": Alias.for_file(picture).to_bytes(),
            }
            store["."]["pBBk"] = Bookmark.for_file(picture)
            # The middle of each icon, as window.html expects them.
            store["Reslope.app"]["Iloc"] = (212, 218)
            store["Applications"]["Iloc"] = (468, 218)
        shutil.copy(work + "/DS_Store", here + "/DS_Store")
    finally:
        subprocess.run(["hdiutil", "detach", "-quiet", disk], check=True)
