"""Тести копії картинки в стилі Forge: python3 -m unittest sd-remote/test/test_forgesave.py"""
import os, shutil, sys, tempfile, time, unittest

NODE = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "comfyui", "hero3d_ui"))
sys.path.insert(0, NODE)
import forgesave  # noqa: E402

DAY = time.strptime("2026-12-12", "%Y-%m-%d")


class ForgeSave(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.root = os.path.join(self.tmp, "Images")
        os.makedirs(self.root)
        self.src = os.path.join(self.tmp, "a.png")
        try:
            from PIL import Image
            Image.new("RGB", (8, 8), "red").save(self.src)
        except ImportError:
            with open(self.src, "wb") as f:
                f.write(b"\x89PNG fake")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_name_and_numbering_like_forge(self):
        a = forgesave.save(self.src, self.root, None, 123, "p", DAY)
        b = forgesave.save(self.src, self.root, "txt2img", 5, "p", DAY)
        self.assertEqual(a, os.path.join(self.root, "Text2Img", "2026-12-12", "00000-123.webp"))
        self.assertEqual(os.path.basename(b), "00001-5.webp")

    def test_continues_after_existing_files(self):
        day = os.path.join(self.root, "Text2Img", "2026-12-12")
        os.makedirs(day)
        for n in ("00366-1.webp", "00368-1.png", "notes.txt"):
            open(os.path.join(day, n), "w").close()
        self.assertEqual(os.path.basename(forgesave.save(self.src, self.root, None, 7, "p", DAY)), "00369-7.webp")

    def test_img2img_for_inpaint_and_facefix(self):
        for kind in ("inpaint", "facefix"):
            self.assertIn(os.sep + "Img2Img" + os.sep, forgesave.save(self.src, self.root, kind, 1, "p", DAY))

    def test_webp_quality_100_with_metadata(self):
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("нема Pillow")
        path = forgesave.save(self.src, self.root, None, 1, "cat\nSteps: 8", DAY)
        with Image.open(path) as im:
            self.assertEqual(im.format, "WEBP")
            comment = im.getexif().get_ifd(0x8769)[0x9286]
            self.assertEqual(comment[:8], b"UNICODE\x00")
            self.assertEqual(comment[8:].decode("utf-16-be"), "cat\nSteps: 8")

    def test_images_root_lookup(self):
        out = os.path.join(self.root, "Text2Img")
        os.makedirs(out)
        self.assertEqual(forgesave.images_root(None, out, "/nope"), self.root)
        self.assertEqual(forgesave.images_root(self.root, "/x/output", "/nope"), self.root)
        base = os.path.join(self.tmp, "Packages", "ComfyUI")
        os.makedirs(base)
        self.assertEqual(forgesave.images_root(None, "/x/output", base), self.root)
        self.assertIsNone(forgesave.images_root(None, "/x/output", "/nope/deeper"))


if __name__ == "__main__":
    unittest.main()
