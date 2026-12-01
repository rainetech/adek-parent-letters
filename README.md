# ADEK Parent Letters

A single web page that makes every ADEK parent letter for a school. A school leader uploads the NWEA MAP Growth
exports they already have, plus the school's internal grades, and downloads one zip file with the letters.

ADEK asks American curriculum schools to write to parents after each NWEA MAP Growth window, comparing each
child's school marks with their MAP percentile in each subject. That comparison decides which letter a child gets
(Template 2, 3 or 4). Schools also send one general letter per grade band (Template 1A, 1B, 1C) with an FAQ.

## Privacy

Everything runs in the browser. There is no server, no database, no login and no analytics. The published site is
one self-contained `index.html` with every script, style, library and Word template inline. It makes no network
requests, and its Content-Security-Policy (`default-src 'none'`, `connect-src 'none'`) means it cannot. School
details typed into the form are remembered on the device. Student data is never stored.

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
  1_All_families/        Template 1A, 1B, 1C and the Parent FAQ with the school's details filled in
  2_Print_packs/         Grade 7/7A_Template_3.docx ...   one file per class per template, a new page per letter
  3_Individual_letters/  Grade 7/7A/<student_id>_<student name>_T3.docx
  Letter_Log.xlsx        one row per student, with empty columns for the school's record
```

Students whose data does not fit a letter are held for review and listed with the reason. No letter is made for
them. The school fixes the data and uploads again.

## Printing by class

Step 4 lists every class with how many letters of each kind it has. Each class downloads as one Word file with
every letter for that class in name order, each starting on a new page, and the home learning plan after each
Template 3 and Template 4 letter when it is turned on. Students held for review or with Template 1B only are counted
in the list but get no letter. The step 3 table can also be filtered by class.

## Host mode

Another page of the same site can open this page with `#host` on the address (`index.html#host`) and hand the data
in, so there is nothing to upload. The upload steps are hidden, and the check and download become steps 1 and 2.
The host page calls the page's `window.ParentLettersHost` once the frame has loaded:

```
ParentLettersHost.load({
  nwea,       // { students, school_name, window_label, files, warnings }, the shape readNweaFiles() returns
  grades,     // rows: student_id, student_name, grade, class, english_mark, mathematics_mark, science_mark
  school,     // optional: school_name, assessment_window, principal_name, contact_name_title, contact_details
  schoolKey,  // optional short code: the details typed in are remembered per school
  hasAreas,   // whether the MAP results carry instructional areas, so the wording can be drafted
  note,       // a line saying where the data came from
})            // returns { ok, students }
ParentLettersHost.waiting(message)
ParentLettersHost.empty(message)
```

What the host sends is routed, drafted and built exactly as uploaded files are. The page still makes no network
request, and nothing about students is stored. In host mode the Buy me a coffee button and prompt are not shown.

## Editing the wording

The strengths, skills to develop and learning goals can be edited straight on the page: each student with a
letter has an Edit button in the step 3 table, and a Wording filter finds the letters still to complete. Edits go
into the letters at once. They are held on the open page only, never stored, so the page asks before it closes
with edits that have not been downloaded. For teachers who prefer a spreadsheet, Teacher_Wording.xlsx still
downloads with the current wording and can be added back in step 2; edits made on the page take precedence.

## Home learning plan

Each Template 3 and Template 4 letter can be followed by a home learning plan. For each subject the letter is
about it gives:

- things to try at home: the Family Plan activities from the teacher MAP dashboard, then this site's own further
  activities, each with a way to take it further;
- a worked example at the student's grade;
- practice questions at the student's grade, from the dashboard's practice booklets, with a reading text where the
  questions need one, and the answers for the adult at the end.

A tick box in step 4 turns the plan off.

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

The dashboard marks its activities and booklets as drafts awaiting review, and the page says so. Read the plan
pages before they go to families.

The layout of the plan is at the end of `templates/Template_3_Different_Results.docx` and
`templates/Template_4_Additional_Support.docx`, between `{{#has_plan}}` and `{{/has_plan}}`.

## Changing the letter wording

The letters are the Word files in `templates/`. Open one in Word, edit the wording, and leave the `{{tags}}`
exactly as they are. Templates 2, 3 and 4 are wrapped in `{{#letters}}` and `{{/letters}}` so one file can make a
single letter or a whole class pack. Keep both of those tags too. Then rebuild.

The results table draws each percentile as a bar and each performance level as a coloured label. These come
from tags such as `{{@math_bar_xml}}` and `{{@math_level_xml}}`: leave them in their cells. The colours are set
in `src/letters.js` (`LEVEL_COLOURS`) and match the guide to the results in Template 1B.

## Support

The page has a Buy me a coffee button, and a short prompt after the letters download, as the teacher MAP
dashboard does. Both are plain links that open in a new tab: no third-party script is loaded, so the page still
makes no network request of its own. "Don't show this again" is remembered on the device. The link is
`SUPPORT_LINKS` in `src/app.js`; leave it empty to hide both.

## Changing the mark threshold

`data/letter_rules.json` holds the rules. `school_mark_expected` is the school mark that counts as on track
(65, ADEK's mark for meeting expectations; `school_mark_above`, 75, is recorded for reference). `map_expected_percentile` is the MAP percentile that counts as on track (41). Change the number,
run the tests, and rebuild.

## Tests and build

Needs Node 22 or later.

```
npm ci
npm test            the reading, joining, drafting, routing, Excel and zip tests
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
| `src/homeplan.js` | Picks the goal area and the home activities for each plan page. |
| `data/home_activities.json`, `data/home_activities_more.json` | The plan's activities and questions. |
| `src/app.js`, `src/page.html`, `src/styles.css` | The page itself. |
| `build/build.mjs` | Puts everything into one `dist/index.html`. |
| `build/check-site.mjs` | The browser checks. |

Only `src/app.js` knows about the page. The other modules take plain data, so a later version can feed them from
another source instead of uploads.

The two accent colours are the first block in `src/styles.css`.

## Libraries

Pinned in `package.json` and `package-lock.json`, and inlined into the page at build time. Nothing is loaded from
a CDN when the page runs.

| Library | Version | Licence | Used for |
| --- | --- | --- | --- |
| docxtemplater | 3.71.1 | MIT | Filling the Word templates |
| PizZip | 3.3.0 | MIT or GPL-3.0 (used under MIT) | Reading the templates and writing the zip |
| SheetJS Community Edition | 0.20.3, from cdn.sheetjs.com | Apache-2.0 | Reading and writing Excel files |

Build and test tools, not shipped in the page: esbuild 0.28.2 (MIT) and Playwright 1.65.1 (Apache-2.0).
