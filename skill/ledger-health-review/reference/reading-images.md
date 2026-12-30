# Reading photos, screenshots and scanned pages

Read these by looking at them. Accuracy matters more than speed: one wrong digit makes a false finding.

1. **Order.** Files are numbered in upload order (`0_`, `1_` ...). Within a report, use the printed page number, else the
   first date on each image, else the file number.
2. **Make them readable.** `pip install -q pillow pillow-heif` if needed. Turn anything other than PNG / JPG into PNG
   (`.heic` / `.heif`: call `pillow_heif.register_heif_opener()` first; `.tif`: every frame is a page; scanned PDF: one PNG
   per page at 200 dpi, e.g. with `pip install -q pymupdf`). Rotate sideways photos. For a tall or dense image, crop it
   into strips of about 25 printed rows with a two-row overlap, enlarged 2x if the digits are small:
   ```bash
   python3 -c "
   import sys; from PIL import Image, ImageOps
   im=ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGB'); n=int(sys.argv[2]); h=im.height/n
   for i in range(n): im.crop((0,max(0,int(i*h-h*.08)),im.width,min(im.height,int((i+1)*h+h*.08)))).save(f'/tmp/lh/strip{i+1}.png')" /tmp/lh/in/0_page.jpg 4
   ```
3. **Transcribe.** Open each image with the Read tool and write one CSV row per printed row, with the report's own columns
   and the image name. Copy the account or contact heading onto every line under it. Copy amounts and dates as printed;
   convert them only when building `structured.json`.
4. **Overlaps.** Scrolling screenshots repeat rows. Drop a repeat only where the last rows of one image match the first
   rows of the next. Two identical payments inside one image are both real.
5. **Prove it.** Compare your sums with every printed total (account, contact, page, grand total) and the running balance
   if there is one. If they differ, zoom in and read again: 3/8, 1/7, 5/6 and 0/8 are the usual mix-ups.
6. **Never guess a figure.** If an amount cannot be read, leave that row out and list it in `source.warnings` (image, contact,
   what is missing). If a total still does not agree, or part of a report is cut off, give the difference there too. If the
   general ledger itself cannot be read, stop and report the error, asking for a clearer copy or the Excel export.
7. Always add to `source.warnings` which sheets were read from images, so the reviewer can spot-check them.
