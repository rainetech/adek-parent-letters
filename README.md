# ADEK Parent Letters

A single web page that makes every ADEK parent letter for a school, and a home learning booklet for each child
who needs one. A school leader adds the NWEA MAP Growth exports they already have and the school's marks, checks
each student's letter, and prints class by class.

The page works in four steps: your data, your school (its details, logo and colours), check the letters, and print
and send. A panel on the right always shows what will be made.

ADEK asks American curriculum schools to write to parents after each NWEA MAP Growth window, comparing each
child's school marks with their MAP percentile in each subject. That comparison decides which letter a child gets
(Template 2, 3 or 4). Schools also send one general letter per grade band (Template 1A, 1B, 1C) with an FAQ.

## Privacy

Everything runs in the browser. There is no server, no database, no login and no analytics. The published site is
one self-contained `index.html` with every script, style, library and Word template inline. It makes no network
requests, and its Content-Security-Policy (`default-src 'none'`, `connect-src 'none'`) means it cannot. School
details, the school's logo and colours, and the booklet choices are remembered on the device. Student data is
never stored.

This repository is public. It must never hold real student data. The sample files are fictional.

## The three kinds of file a school needs

1. ASG exports (Achievement Status and Growth), one or more, usually one per class. In NWEA MAP Growth open
   MAP Reports, choose Achievement Status and Growth, pick the term and the class, and export as CSV.
2. Class Profile exports, one per subject per class. In MAP Reports choose Class Profile, pick the class and the
   subject, and export as CSV. These are optional. With them, the site drafts the wording about strengths and
   skills to develop from each student's instructional areas.
3. One internal grades file from the school, as .xlsx or .csv, with these columns: `student_id`, `student_name`,
   `grade`, `class`, `english_mark`, `mathematics_mark`, `science_mark`. The site offers a blank template. Once the
   MAP files are loaded it also offers the template with every student's ID, name, grade and class filled in, so
   the school only types the marks.
   Student IDs must match the IDs in NWEA.

These are the same ASG and Class Profile files the teacher MAP dashboard reads.

## What the school gets

```
ADEK_Letters_<school>_<assessment window>.zip
  1_All_families/          Template 1A, 1B, 1C and the Parent FAQ with the school's details filled in
  2_Print_by_class/        Grade 7/7A_Parent_letters.docx            every letter for the class, in name order
                           Grade 7/7A_Home_learning_booklets.pdf     its booklets, in the same order
  3_Individual_letters/    Grade 7/7A/<student_id>_<student name>_T3.docx
  4_Individual_booklets/   Grade 7/7A/<student_id>_<student name>_Home_learning_booklet.pdf
  Letter_Log.xlsx          one row per student, with empty columns for the school's record
```

Letters are Word files, so a school can still edit them. Booklets are PDFs, ready to print or email.

Students whose data does not fit a letter are held for review and listed with the reason. No letter is made for
them. The school fixes the data and adds the files again.

## Checking the letters

The third step shows how many students get each letter, what needs attention before printing, and a table of
every student that can be searched and filtered by letter, grade, class and wording. Opening a student shows why
they get their letter (each subject's school mark beside its MAP result), the wording their letter will carry,
what their booklet works on, and buttons for their letter and booklet on their own.

## Printing by class

The last step lists every class with its letters and booklets. Each class downloads as one Word file with every
letter in name order, each starting on a new page; as one PDF of its booklets in the same order, so the two
collate straight off the printer; or as a zip with both, each student's own files and the class's letter log.
With "We print on both sides" ticked, each booklet in a class PDF is brought to an even number of pages, so a
booklet never shares a sheet with the next child's.

## The school's own look

In the second step a school can add its logo (PNG or JPG) and choose a main and an accent colour, or start from a
colour set. Every letter and booklet then carries them: `src/brand.js` recolours the Word templates and puts the
logo in their header just before the letters are made, and gives the booklets the same colours and logo. A main
colour too light for white text is printed a little darker. The performance levels keep their own colour scale.

## Editing the wording

The strengths, skills to develop and learning goals can be edited straight on the page: open a student in the
third step and type in their panel. A Wording filter finds the letters still to write. Edits go into the letters
at once. They are held on the open page only, never stored, so the page asks before it closes with edits that
have not been downloaded. For teachers who prefer a spreadsheet, Teacher_Wording.xlsx still downloads with the
current wording (last step) and can be added back in the first step; edits made on the page take precedence.

## Home learning booklet

A booklet takes a family from where their child is now to the next growth goal. It is a PDF of about 10 to 14
pages, made by `src/booklet.js`:

- a cover with the child's name and the school's logo;
- where the child is now, and the goal: each subject's school mark, MAP percentile and RIT score, and the score
  NWEA projects by the end of the growth period (read from `ProjectedRIT` in the ASG file), with where to start in
  each subject the booklet works on and what is already strong;
- the four weeks at a glance, to tick off;
- week by week: one short activity for each subject each week (two when the booklet is about one subject), each
  with a way to go further, then a quick check of a few practice questions;
- a worked example and the practice questions at the student's grade, with a reading text where they need one;
- the answers for the adult, on their own page.

A booklet works on the subjects its letter is about, weakest first, and no more than three. By default booklets go
to students on Templates 3 and 4; the last step can give one to every student with a letter (for a student who is
on track, the two subjects with most room to grow) or to nobody. When the MAP files hold no projection, the
booklet says the growth goal is agreed with the teacher.

The built-in PDF fonts cover Western European text. A few mathematical signs are drawn from the Symbol font, and
any other character is reduced to its base letter, so a name written in another script is not drawn.

The goal area is picked the dashboard's way: the weakest instructional area in the Class Profile file, named only
if it is more than 8 RIT below the student's overall score. Then the activities and all the questions are for that
area. Otherwise, or without Class Profile files, the activities are the all-round set and the questions are three
from each area (Reading keeps to one section, because its questions are about that section's texts). This rule is
separate from the letter's own wording, which names the lowest area.

Where the content lives:

| File | What it is | How to change it |
| --- | --- | --- |
| `data/home_activities.json` | Family Plan activities and booklet questions, copied from the dashboard | Change them in the dashboard, then run `node tools/import-home-activities.mjs <dashboard checkout>` |
| `data/home_activities_more.json` | This site's further activities, three per set, by the same keys (`ma.68.geo`) | Edit the file, then run the tests |

The tests check the further activities for length, repeats, em dashes, and words unsuitable for a UAE school.

The dashboard marks its activities and booklets as drafts awaiting review, and the page says so. Read a booklet
through before they go to families.

Templates 3 and 4 still end with the earlier Word layout of these pages, between `{{#has_plan}}` and
`{{/has_plan}}`. It is no longer filled in: the booklet has taken its place.

## Changing the letter wording

The letters are the Word files in `templates/`. Open one in Word, edit the wording, and leave the `{{tags}}`
exactly as they are. Templates 2, 3 and 4 are wrapped in `{{#letters}}` and `{{/letters}}` so one file can make a
single letter or a whole class file. Keep both of those tags too. Then rebuild.

The results table draws each percentile as a bar and each performance level as a coloured label. These come
from tags such as `{{@math_bar_xml}}` and `{{@math_level_xml}}`: leave them in their cells. The colours are set
in `src/letters.js` (`LEVEL_COLOURS`) and match the guide to the results in Template 1B.

## Support

The page has a Buy me a coffee link at the foot of the pack panel, and a short prompt after the letters download,
as the teacher MAP dashboard does. Both are plain links that open in a new tab: no third-party script is loaded, so the page still
makes no network request of its own. "Don't show this again" is remembered on the device. The link is
`SUPPORT_LINKS` in `src/app.js`; leave it empty to hide both.

## Changing the mark threshold

`data/letter_rules.json` holds the rules. `school_mark_expected` is the school mark that counts as on track
(65, ADEK's mark for meeting expectations; `school_mark_above`, 75, is recorded for reference).
`map_expected_percentile` is the MAP percentile that counts as on track (41). Change the number, run the tests,
and rebuild.

## Tests and build

Needs Node 22 or later.

```
npm ci
npm test            the reading, joining, drafting, routing, booklet, branding, Excel and zip tests
npm run build       writes dist/index.html
npx playwright install chromium
npm run check       loads the sample files into the built page in a real browser
```

`npm run check` also takes `BROWSER=webkit` for Safari's engine, `PW_CHANNEL=chrome` to use an installed Chrome,
and `TARGET=<url>` to check the live site.

The GitHub Actions workflow in `.github/workflows/pages.yml` runs all of this on every push to `main` and
deploys `dist/` to GitHub Pages.

## How it is put together

| Path | What it is |
| --- | --- |
| `src/nwea.js` | Reads ASG and Class Profile CSV files together. |
| `src/prepare.js` | Joins MAP results to internal grades, drafts wording and routes every student. |
| `src/routing.js` | Decides each student's letter and builds the data for the Word template. |
| `src/excel.js` | Reads the grades and wording files and writes the Excel files. |
| `src/letters.js` | Plans the zip, renders the Word files, joins a class's letters into one file and writes the letter log. |
| `src/homeplan.js` | Picks the goal area, the home activities and the practice questions for a subject. |
| `src/booklet.js` | What each child's booklet says, and the PDF it is drawn as. |
| `src/brand.js` | The school's logo and colours on the letters and booklets. |
| `data/home_activities.json`, `data/home_activities_more.json` | The booklets' activities and questions. |
| `src/app.js`, `src/page.html`, `src/styles.css` | The page itself. |
| `build/build.mjs` | Puts everything into one `dist/index.html`. |
| `build/check-site.mjs` | The browser checks. |

Only `src/app.js` knows about the page. The other modules take plain data, so a later version can feed them from
another source instead of uploads.

The page's own colours are the first block in `src/styles.css`. They are separate from a school's look.

## Libraries

Pinned in `package.json` and `package-lock.json`, and inlined into the page at build time. Nothing is loaded from
a CDN when the page runs.

| Library | Version | Licence | Used for |
| --- | --- | --- | --- |
| docxtemplater | 3.71.1 | MIT | Filling the Word templates |
| PizZip | 3.3.0 | MIT or GPL-3.0 (used under MIT) | Reading the templates and writing the zip |
| SheetJS Community Edition | 0.20.3, from cdn.sheetjs.com | Apache-2.0 | Reading and writing Excel files |
| jsPDF | 4.2.1 | MIT | Drawing the home learning booklets |

Build and test tools, not shipped in the page: esbuild 0.28.2 (MIT) and Playwright 1.65.1 (Apache-2.0).
