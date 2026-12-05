# ADEK Parent Letters: admin guide

Last checked 5 December 2026. Repository: `rainetech/adek-parent-letters` (public).

This guide is for you as the owner: the person who maintains the page, publishes it and helps schools use it. The
[README](../README.md) explains the page to a school (which NWEA files to export, what the download holds, how the
booklets work). This guide covers what sits around it: how the page is built, tested and published, how to change
the letters, the rules and the booklet content, and what to do when a school gets stuck.

**This repository is public. Never commit real student data, a real export from NWEA or a school's real marks file,
not even on a branch.** Use the fictional files in `sample/` for every test and screenshot.

## 1. At a glance

| | |
| --- | --- |
| What it is for | Making the parent letters ADEK circular ECO/2026/015 asks American curriculum schools to send after each NWEA MAP Growth window: a Template 2, 3 or 4 letter for each student in Grades 3 to 9 whose marks and MAP results fit one, the general letters (Templates 1A, 1B, 1C) and the Parent FAQ, a letter log, and a home learning booklet (PDF) for each child who needs one. |
| Who uses it | A school leader or assessment coordinator, with the school's NWEA exports and its marks file. Families never see the page, only the letters and booklets. |
| Live address | `https://rainetech.github.io/adek-parent-letters/`, the GitHub Pages address for this repository. If you set a custom domain under Settings, Pages, that becomes the address. |
| Hosting | GitHub Pages, published by the GitHub Actions workflow in `.github/workflows/pages.yml`. There is no server. |
| What is published | One file, `dist/index.html` (about 2.6 MB), with every script, style, library, Word template and sample file inline. |
| Where data lives | Nowhere outside the browser tab. The files a school adds are read in memory and let go when the tab closes. The device remembers only the school's details, its logo and colours, the booklet options and whether to show the support prompt (section 7). |
| Sign-in | None. There are no accounts, no database and no analytics. |
| Network | None. The page's Content-Security-Policy (`default-src 'none'`, `connect-src 'none'`) stops it making any request, and the browser checks hold it to that. Once loaded it also works offline. |
| Links to it | Because the page is public and has no sign-in, a link to it anywhere (an intranet tile, an email, a staff page) gives nothing extra: anyone with the address can use it. |
| Copies elsewhere | The rules and booklet content may also be copied into a private platform that makes the same letters with its own Word templates. A change made here does not reach such a copy on its own (section 4.4). |

How the page works, in one pass:

1. "Your data": the school adds its MAP exports and its marks file. `src/nwea.js` reads the MAP files, `src/prepare.js` joins them to the marks.
2. "Your school": the details printed on every letter, and the school's logo and colours (`src/brand.js`).
3. "Check the letters": `src/routing.js` decides each student's letter; the page shows the counts, what needs attention and each student's panel.
4. "Print and send": `src/letters.js` fills the Word templates, joins each class's letters, and `src/booklet.js` draws the booklets with jsPDF. Everything downloads as files.

## 2. Access

There are no accounts in the page, so there are no roles to grant or remove. Anyone with the address can use every
part of it. What matters for you is who can change what is published, and that is GitHub access.

| Who | What they can do | How it is given | How it is removed |
| --- | --- | --- | --- |
| Anyone with the address | Use the whole page and download everything it makes from their own files | Share the address | Cannot be removed: the page is public |
| You, as the repository owner | Change the code, merge to `main` (which publishes), change GitHub Pages and Actions settings | You own the repository | Not applicable |
| A collaborator with write access | Push branches (including `main`, unless a branch rule stops it), open and merge pull requests, and start the workflow by hand. A push or merge to `main` publishes once the tests pass | GitHub, Settings, Collaborators, "Add people" | GitHub, Settings, Collaborators, remove the person |
| The school's NWEA user | Make the exports the page reads | NWEA's own roles: the Data Export Scheduler needs the District or School Assessment Coordinator role | In NWEA, by the school |

### Giving someone the ability to change the page

1. Open the repository on GitHub, then Settings, Collaborators.
2. Choose "Add people" and invite their GitHub account. The repository belongs to a personal account, so every collaborator gets the same write access; there is no read-only or review-only role.
3. Ask them to work on a branch and open a pull request, so the tests and browser checks run before anything reaches `main`. Nothing enforces this unless you add a branch rule for `main` (Settings, Branches) that requires a pull request and the "build" check. Without one, a direct push to `main` still runs the tests before it deploys, but nobody reviews it.

### Removing that ability

1. Settings, Collaborators.
2. Remove the person. Their open pull requests stay open; close any you do not want.

### Checking who can change it

Settings, Collaborators lists everyone with access. Settings, Environments, `github-pages` shows which branches may
deploy: check that it is limited to `main`, because that rule is the only thing stopping a manual run from another
branch publishing that branch (section 8.3).

## 3. Before each MAP window

Schools use the page three times a year at most: after Fall, Winter and Spring testing. Do these in order a week or two
before a window closes, so the live page is ready when schools export their results.

1. Check whether ADEK has issued a new circular or new letter wording. If the wording changed, update the templates (section 4.3). If the thresholds changed, update `data/letter_rules.json` (section 4.4). Either way, make the same change in any private copy.
2. If the activities or practice questions changed in the teacher MAP dashboard, import them again (section 4.5).
3. Bring your local copy up to date and run the full check (section 8.2): `npm ci`, `npm test`, `npm run build`, `npm run check`.
4. If NWEA has changed its export (new column names, a new term format), test with a real export on your own computer only, never committed. The page shows how it read each file under "Read as" and the window in "Window". A window shown as "Not found" means the term names did not parse.
5. Merge your changes to `main` and watch the workflow run in the Actions tab until "deploy" is green.
6. Check the live page: `TARGET=https://rainetech.github.io/adek-parent-letters/ npm run check`.
7. Tell the schools the page is ready, and remind them to open it fresh rather than from a copy saved last window (section 9). The page shows no build date or rules version, so you cannot tell from a school's screen which version they have: the only sure way is to have them open the live address.

### What changes from window to window

The routing is the same in every window. What differs is the growth goal in the booklets:

| Window | Growth goal in a booklet |
| --- | --- |
| Fall, from a data export | The test's RIT plus NWEA's typical Fall to Spring growth (Fall to Winter if there is no Spring figure) |
| Winter, from a data export | The test's RIT plus the typical Winter to Spring growth |
| Spring | None: no growth is left in the school year. The booklet says the goal is agreed with the teacher |
| Any window, from ASG reports | `ProjectedRIT` (or the RIT plus `ProjectedGrowth`), only when the ASG file has no end scores yet, so its scores are the start of the comparison period. An ASG file with end scores, or Class Profile reports alone, give no goal |

### What a school does each window

The README has the detail. In short: export the Comprehensive Data File (or the ASG and Class Profile reports) as
CSV, fill in the marks file (the page offers it with every student already listed), add both to "Your data", check
the school details and the "Date on the letters", read the check, and download class by class.

## 4. Everyday tasks

### 4.1 Try the page with the sample data

1. Open the live page, or build it and open `dist/index.html`.
2. On "Your data", choose "See it working with sample data". This loads the six sample CSV files and `sample/Internal_Grades.xlsx` (all fictional).
3. Go to "Check the letters". The sample gives Template 2: 2, Template 3: 2, Template 4: 3, Template 1B only: 1 and Held for review: 3, with one student outside Grades 3 to 9.
4. To clear it, go to "Print and send" and choose "Start again" in the action bar. This clears the MAP files, the marks, any teacher wording file and wording typed on the page, and keeps the school details and look.

### 4.2 Help a school through the four steps

Ask the school what they see at each step; every message they quote is listed in section 9.

1. "Your data". MAP files go in "Drop your MAP files here" (a zip from NWEA, or CSV files, all at once). The marks file goes in "Drop your school marks file here". With a district export, they choose their school under "Make the letters for". The action bar says what is missing ("Now add your school marks.") until "Next: your school" is available.
2. "Your school". All six fields are required: "School name", "Principal's name", "Who parents should contact", "How to reach them", "Date on the letters" and "Assessment window". Every letter, booklet and the letter log wait until they are filled in (only "Teacher wording to check (Excel)" and the marks templates do not). The meeting date for Templates 3 and 4 is the letter date plus 14 days. With a district export, choosing a school empties the principal and contact fields unless details were kept for that school on this device, so one school's principal never signs another's letters.
3. "Check the letters". The count tiles filter the table. "Before you print" lists what blocks a clean print run: school details, students "Held for review", and letters whose wording is still to write. Opening a student shows "Why this letter", "What the letter says" (editable, then "Save wording") and their "Home learning booklet".
4. "Print and send". Choose who gets a booklet ("Make a booklet for") and how long it runs ("It runs for"), then either "Download everything (zip)" or, class by class, "Letters (Word)", "Booklets (PDF)" or "Both (zip)".

Wording typed on the page is held in the open tab only. The page asks before closing only while nothing has been
downloaded since the last "Save wording". Any letter, booklet, class file or general letter download, and "Teacher
wording to check (Excel)", switches that warning off, even when the file does not hold the edit (one other student's
booklet, or Template 1A, is enough). "Start again" and "See it working with sample data" also throw edits away. Ask
schools to finish with "Download everything (zip)" or "Teacher wording to check (Excel)", which hold every edit.

### 4.3 Change the letter wording

The letters are the seven Word files in `templates/`. Each is filled by docxtemplater with `{{tags}}`.

1. Open the template in Word on a branch of your local copy.
2. Edit the wording. Leave every `{{tag}}` exactly as it is, including `{{#letters}}` at the start and `{{/letters}}` at the end of Templates 2, 3 and 4, the `{{#has_other_subjects_note}}` block in Templates 3 and 4, and the results table cells holding `{{@eng_read_pct_xml}}`, `{{@eng_read_level_xml}}` and the other subjects' equivalents.
3. Save it as a normal Word document (.docx).
4. Run `npm test`. "every template and every Word file in the download is well-formed XML" and the download tests fail if a tag is broken or unknown.
5. Run `npm run build` and `npm run check`, then open a few letters from the download in Word.
6. Open a pull request, then merge.

The tags each template uses:

| Template | Tags |
| --- | --- |
| 1A, 1B, 1C | `school_name`, `letter_date`, `principal_name`, `contact_details` |
| Parent FAQ | `school_name`, `letter_date`, `contact_name_title`, `contact_details` |
| 2, 3, 4 | `school_name`, `letter_date`, `principal_name`, `contact_name_title`, `contact_details`, `assessment_window`, `student_name`, `grade`, and each subject's `_mark`, `@..._pct_xml` and `@..._level_xml` (`eng_read`, `eng_lang`, `math`, `sci`) |
| 2 only | `strengths`, `learning_goals` |
| 3 and 4 | `strengths`, `skills_to_develop`, `focus_subject`, `focus_percentile`, `focus_students_better`, and the `has_other_subjects_note` block around `other_subjects_note`. Template 4 also uses `focus_subjects_list` |

Templates 1A, 1B, 1C and the FAQ can use any of the six school fields (`school_name`, `principal_name`,
`contact_name_title`, `contact_details`, `letter_date`, `assessment_window`). A tag the code does not fill stops that letter with "No value for {{tag}}" rather than printing a blank. Templates 3
and 4 ask for a meeting "within the next two weeks"; the exact date (letter date plus 14 days) is on the page, in the
letter log and in the booklet, not in the letter.

A private copy of this tool keeps its own Word templates, which differ from these, so a wording change ADEK asks for
has to be made there too.

The school's colours are applied by swapping the template colours `2B5C8A`, `2E74B5`, `0563C1`, `1F4468`, `1F4D78`,
`E07B1A`, `B4530B`, `FDF1E4`, `EEF3F8`, `F4F7FA` and `D6DFE9` (`brandColours` in `src/brand.js`). Use those colours
for anything that should follow a school's look, and any other colour for what should not. The logo goes in
`word/header1.xml`, so keep a header in every template.

### 4.4 Change the thresholds

`data/letter_rules.json` holds the routing rules.

| Field | Now | What it does |
| --- | --- | --- |
| `school_mark_expected` | 65 | A school mark at or above this is at the expected level |
| `school_mark_above` | 75 | Recorded for reference; not used in routing |
| `map_expected_percentile` | 41 | A MAP percentile at or above this is at the expected level |
| `meeting_due_days` | 14 | Days from the letter date to the meeting date. Templates 3 and 4 say "within the next two weeks" in their own words, so change those too |
| `eligible_grades` | 3 to 9 | Grades that get a MAP results letter |
| `percentile_bands` | five levels | The performance level for each percentile range |
| `subjects` | four | Each MAP subject and the marks column it is compared with (English marks are used for both Reading and Language Usage) |
| `outcomes` | four | Which letter each combination of mark and MAP gives |
| `templates` | seven | Each letter's Word file name, which wording fields its teacher fills in, and whether it needs a meeting |
| `version` | 2026-12-01 | A record for you; nothing reads it, so the page, the downloads and the letter log do not show it |

1. Change the number and the `version` date.
2. Run `npm test`. The routing tests use a fixed set of test students (`test/fixtures/routing_rows.json` and the sample files) and fail if their letters change; update the expected results only after checking each change is what you meant.
3. Build, run the browser check, open a pull request and merge.

Changing `eligible_grades` also needs the page's text changed: "Grades 3 to 9" is written into `src/app.js`,
`src/page.html`, `src/routing.js` and Template 1B, and the booklets have practice questions only for Grades 3 to 9. Renaming a level in `percentile_bands`
loses its colour, because the colours are keyed by name in `LEVEL_COLOURS` (`src/letters.js`), `DEFAULT_THEME.levels`
(`src/booklet.js`) and the level chips in `src/styles.css`, and Template 1B's guide to the results names them too. Changing `subjects` needs template and code
changes; do not change it on its own.

If a private platform keeps copies of `letter_rules.json`, `home_activities.json` and `home_activities_more.json`,
copy the files across after any change here and follow that platform's own guide to check them.

### 4.5 Update the booklet activities and questions

Two files feed the booklets.

| File | Where it comes from | How to change it |
| --- | --- | --- |
| `data/home_activities.json` | The Family Plan activities and practice booklets of the teacher MAP dashboard (`rainetech/teachermapdata.github.io`) | Change them in the dashboard, then import (below). Do not edit by hand |
| `data/home_activities_more.json` | This site's own further activities, three per set, keyed like `ma.68.geo` | Edit the file directly |

To import:

1. Pull the latest dashboard into a local checkout.
2. In this repository run `node tools/import-home-activities.mjs <path to the dashboard checkout>`. It prints how many activity sets and practice sections it copied and how many activity sets are not yet reviewed, and stops with a message if a set is missing or any text is empty or holds an em dash. It does not check the wording for anything unsuitable for a UAE school, so read the diff before you commit it.
3. Run `npm test`. "the imported activities cover every subject, goal area and band for Grades 3 to 9" fails if a set is missing.
4. Build, check, open a pull request and merge.

An activity set counts as reviewed when the dashboard marks its English version reviewed; a practice section, when
the dashboard marks the practice booklet for that subject and grade reviewed in English. While any set or section in the booklets to be
made is unreviewed, the "Print and send" step shows "The activities and questions in the booklets are drafts that a
teacher has not yet reviewed. Read one booklet through before you send them home." The booklets themselves carry no
such note. On 5 December 2026 everything (51 activity sets, 91 practice sections) was unreviewed, so every school sees
this note.

When you edit `home_activities_more.json`, the tests hold each activity to 50 to 150 words, its "further" line to 10
to 60 words, no repeats, no em dashes, and no word unsuitable for a UAE school or that blames a family. Those last two
word checks run on this file only, not on the imported `home_activities.json` (which passed them on 5 December 2026).

### 4.6 Change or hide the support link

The "Buy me a coffee" link at the foot of "Your pack", and the "Was this useful?" prompt after a full download, both
come from `SUPPORT_LINKS` in `src/app.js`. Change the address there, or set it to an empty string to hide both. They are
plain links that open in a new tab, so the page still makes no request of its own. A school that chooses "Don't show
this again", or follows the link from the prompt, is not asked again on that device.

### 4.7 Change the page's own look

The page's colours are the first block of `src/styles.css`. They are separate from a school's look, which only
affects the letters, the booklets and the preview sheets. Keep `</style` out of the file: the build refuses it.

### 4.8 Update a library

The four libraries (docxtemplater, PizZip, SheetJS, jsPDF) are pinned in `package.json` and `package-lock.json` and
inlined at build time.

1. Change the version in `package.json`. SheetJS comes from its own CDN as a tarball, so change its URL rather than a version number.
2. Run `npm install` to update the lock file.
3. Run `npm test`, `npm run build` and `npm run check`. The browser check fails if the new version makes any network request or breaks the Content-Security-Policy.
4. Update the libraries table in the README.

### 4.9 Look at real output from the samples

- `node tools/render-sample.mjs [folder]` writes every sample letter, booklet, class file and general letter to a folder (`sample_output/` by default, ignored by git), so you can open them in Word and a PDF reader.
- `node tools/make-comprehensive-sample.mjs` rewrites `sample/comprehensive/` from the sample report files, so the two forms of export stay the same school. Run it after changing the sample reports; the tests hold the two to the same letters.

## 5. Data in and out

### What the page reads

| Input | Form | What is used |
| --- | --- | --- |
| Comprehensive Data File | The zip from NWEA's Data Export Scheduler, or the CSV files inside it | `AssessmentResults.csv` (percentile, RIT, instructional areas, growth projections), `StudentsBySchool.csv` (names and grades), `ClassAssignments.csv` (classes, optional). The accommodations and programme files are shown as "Not needed"; any other CSV in the zip is "Not recognised" and ignored |
| Combined Data File | One CSV | Read by the same rules, without classes |
| ASG reports | CSV, usually one per class | Names, grade, percentile, RIT, class, teacher, `ProjectedRIT` or `ProjectedGrowth` |
| Class Profile reports | CSV, one per subject per class | Instructional area scores, for drafted wording and the booklet's goal area |
| School marks | .xlsx, .xls or .csv, first sheet only | See below |
| Teacher wording (optional) | The `Teacher_Wording.xlsx` the page makes, edited | `student_id`, `strengths`, `skills_to_develop`, `learning_goals` |

Each MAP file is listed with how it was read ("ASG", "Class Profile", "Assessment results", "Student list", "Class
list", "Not needed" or "Not recognised") and the rows used. Headings are matched ignoring case, spaces and
punctuation. The page never reads date of birth, gender or ethnic group, even though `StudentsBySchool.csv` holds them.

How MAP rows are chosen:

- Only Growth tests are used. Screening tests and rows with an invalid or missing score are left out, with a note.
- One window only: the newest term in the ASG files or the data export. Rows from other windows are left out, with a note saying which.
- A student who sat a subject twice gets the test NWEA counts towards growth (`GrowthMeasureYN`), or else the latest.
- Where files disagree on a percentile, the note names the student and which file was used.
- A district export lists every school; nothing is made until one is chosen under "Make the letters for".

The school marks file needs these columns. The headings under "Also accepted" work too, matched the same loose way;
any other column is ignored.

| Column | Also accepted | Required |
| --- | --- | --- |
| `student_id` | studentid, id, studentnumber, studentno, esisid, esis | Yes |
| `student_name` | studentname, name, fullname, student | No, but used when the MAP files carry no names |
| `grade` | gradelevel, studentgrade, year | No, but used when the MAP files carry no grade |
| `class` | classname, section, homeroom | No, but decides the class a student prints with when the MAP files give no class, or more than one (a class named in an ASG report or a single class in `ClassAssignments.csv` wins) |
| `english_mark` | english, ela, englishlanguagearts, languagearts | Yes |
| `mathematics_mark` | mathematics, math, maths, mathmark, mathsmark | Yes |
| `science_mark` | sciencemark, science | Yes |

Marks are out of 100 ("88" and "88%" both work). A mark outside 0 to 100 counts as no mark, and a MAP percentile
outside 1 to 99 counts as not tested; both are named in the notes. Student IDs are matched
ignoring leading zeros, a trailing ".0" and letter case, so `00123`, `123` and `123.0` are the same student. If an ID
appears twice, the first row is used and a note says so.

### Adding files again

- A MAP file with the same name as one already added replaces it. A zip added again replaces everything it gave before.
- A new marks file replaces the old one. A new teacher wording file replaces the old one.
- Wording typed on the page wins over the teacher wording file, which wins over the drafts. A blank cell in the wording file falls back to the draft.
- "Remove all MAP files", the "Remove" button on each file, and "Remove teacher wording" take files out.

### How each student is routed

For each subject with a MAP result, the mark and the percentile give an outcome:

| School mark | MAP percentile | Outcome |
| --- | --- | --- |
| 65 or more | 41st or more | Template 2 (on track) |
| 65 or more | below 41st | Template 3 (marks ahead of MAP) |
| below 65 | below 41st | Template 4 (needs support) |
| below 65 | 41st or more | To review |
| none | any | To review |

The student's letter is the most serious outcome across their subjects: Template 4, then 3, then 2. A student whose
outcomes are only Template 2 and "To review", or only "To review", is held for review and gets no letter. A student
with no MAP result in any subject gets "Template 1B only". A student outside Grades 3 to 9 gets no letter, and so does
a student whose grade is blank in both the MAP files and the marks file. A subject "to review" next to a Template 3
or 4 subject does not stop the letter, and the letter does not mention it; nothing under "Before you print" flags it
either. It shows as "To review" in the student's "Why this letter" table and as "Review" in the letter log, and the
booklet (if there is one) says the teachers will talk it through with the family. Filter the letter log on the
outcome columns to find these students before the meetings.

Wording is drafted only from instructional areas (Class Profile reports or a data export): the strongest and weakest
area in the subjects concerned. With ASG reports alone there is nothing to draft from, so each letter prints "[Teacher
to complete: ...]" until wording is typed or added.

### What the page makes

| Download | Label | Contains |
| --- | --- | --- |
| Everything | "Download everything (zip)" | `ADEK_Letters_<school>_<window>.zip`: `1_All_families/` (Templates 1A, 1B, 1C and the Parent FAQ), `2_Print_by_class/` (each class's letters as one Word file and booklets as one PDF, in the same name order), `3_Individual_letters/`, `4_Individual_booklets/` and `Letter_Log.xlsx` |
| One class | "Letters (Word)", "Booklets (PDF)", "Both (zip)" | That class only; the zip has its own letter log |
| One student | "Letter (Word)", "Booklet (PDF)" in the student's panel | That student only |
| General letters | "Template 1A: Grades 1 and 2 (Word)", "Template 1B: Grades 3 to 9 (Word)", "Template 1C: Grades 10 to 12 (Word)", "Parent FAQ (Word)" | The school's details filled in |
| Letter log | "Letter log (Excel)" | One row per student: ID, name, grade, class, status, letter, focus subject, each subject's outcome, whether a meeting is needed and by when, hold reason, where the wording came from, whether there is a booklet, then empty columns for the school's record (`sent_on`, `sent_by`, `channel`, `meeting_date`, `meeting_attendees`, `plan_agreed`, `next_review_date`, `notes`) |
| Teacher wording | "Teacher wording to check (Excel)" | `Teacher_Wording.xlsx`: each student with a letter and their current wording, for teachers to edit and add back |
| Marks templates | "Download a blank template", "Download the template with your students filled in", "Download sample marks" | The marks file with headings only; with each student's ID, name, grade and class from the MAP files; the fictional sample |

Every one of these, apart from the blank template, the sample marks and the general letters, names students. Anyone using the page can
make them. Schools should keep them as they keep any pupil record.

A booklet goes, by default, to students on Templates 3 and 4. It works on the subjects the letter is about, weakest
first, three at most; with "Every student with a letter", a student on Template 2 gets the two subjects with most room
to grow. Booklets run 4, 8 or 12 weeks (about 9 to 14, 16 to 28 and 22 to 39 pages). With "We print on both sides of
the paper" ticked, each booklet in a class PDF is brought to an even number of pages.

## 6. Emails, notifications and scheduled jobs

There are none. The page sends nothing, has no server and runs nothing on a schedule. The only automation is the
GitHub Actions workflow (section 8), which runs on a push to `main`, on every pull request, and when you start it by
hand. GitHub emails you if a run fails, depending on your GitHub notification settings.

## 7. Settings and configuration

### In the page

| Setting | Where | Remembered on the device |
| --- | --- | --- |
| School name, principal, contact and how to reach them | "Your school", "Details for the letters" | Yes, for the last school and for each school chosen from a district export (up to 60 schools) |
| Date on the letters | "Your school" | No: it starts at today each time |
| Assessment window | "Your school" | No: it is filled from the MAP files |
| Logo, main colour, accent colour | "Your school", "Your school's look" | Yes. A logo too large for the browser's storage is not remembered; the colours still are |
| Who gets a booklet, how long, printing on both sides | "Print and send", "Home learning booklets" | Yes |
| The support prompt | "Don't show this again" | Yes |

The device stores these under five keys in the browser's local storage: `adek-parent-letters.school`,
`adek-parent-letters.schools`, `adek-parent-letters.brand`, `adek-parent-letters.booklets` and
`adek-parent-letters.support-prompt-off`. Nothing about students is stored. There is no button to forget them: a school
that wants them gone clears the site's data for the page's address in the browser's settings.

### Configuration files

| File | What it holds |
| --- | --- |
| `data/letter_rules.json` | Routing rules, bands, subjects, template file names (section 4.4) |
| `data/home_activities.json` | Imported activities, practice questions, goal areas and the 8 RIT gap that decides whether an area stands out |
| `data/home_activities_more.json` | This site's further activities |
| `data/Internal_Grades_Template.xlsx` | The blank marks template, with a "How to fill this in" sheet |
| `templates/*.docx` | The seven letters |

### Constants in the code

| Constant | File | What it does |
| --- | --- | --- |
| `SUPPORT_LINKS` | `src/app.js` | The support link; empty hides it |
| `SCHOOLS_KEPT` | `src/app.js` | How many schools' details a device keeps (60) |
| `TABLE_LIMIT` | `src/app.js` | Students shown in the check table before the "Show all" button (200) |
| `BOOKLET` | `src/booklet.js` | 15 minutes, three times a week, up to three subjects |
| `BOOKLET_LENGTHS` | `src/booklet.js` | The booklet lengths offered under "It runs for" (4, 8 and 12 weeks) |
| `LEVEL_COLOURS` | `src/letters.js` | The performance level colours in the letters |
| `BRAND_PRESETS` | `src/brand.js` | The colour sets offered in "Your school's look" |

### Environment variables

The page has none. The browser check (`build/check-site.mjs`) reads these on your computer or in CI. None is secret.

| Name | What it does | Required |
| --- | --- | --- |
| `TARGET` | The page to check: a file path or a URL (the live site). Default `dist/index.html` | No |
| `BROWSER` | `chromium` (default) or `webkit` (Safari's engine) | No |
| `PW_CHANNEL` | Use an installed browser, for example `chrome` | No |
| `BIG` | `0` leaves out the 3,000 student run and the district export | No |
| `SLOWDOWN` | Runs the 3,000 student part as if on a slower computer (Chromium only), for example `6` | No |
| `PLAYWRIGHT_MODULE` | Load Playwright from another path | No |

## 8. Behind the scenes

### 8.1 The build

`npm run build` runs `build/build.mjs`, which:

1. Refuses to build if any of the files listed in `own` in `build/build.mjs` contains an em dash: `src/page.html`, `src/styles.css`, every `src/*.js` file except `src/routing.js`, both activities files and `README.md`. `src/routing.js`, `data/letter_rules.json` and this guide are not checked, so keep em dashes out of them by hand (the browser check does catch one that reaches the page's text).
2. Reads the rules, both activities files, the seven templates, the blank marks template, and the six sample CSVs and sample marks at the top of `sample/` (not `sample/comprehensive/`).
3. Bundles `src/app.js` with esbuild for Chrome and Edge 120 and Safari 16 or later.
4. Inlines the four libraries, the data and the app into one script, and the stylesheet into one style block.
5. Writes a Content-Security-Policy with the SHA-256 hash of that script and style, so the browser runs nothing else (images only from `data:` addresses, no connections, no forms).
6. Writes `dist/index.html` and prints its size and the library versions.

Never edit `dist/index.html` by hand: changing one byte of the script or style breaks its hash, and the page stops
working.

### 8.2 Tests

Needs Node 22 or later (CI uses Node 24).

```
npm ci
npm test                         unit tests: reading, joining, routing, drafting, booklets, branding, Excel, zip
npm run build
npx playwright install chromium  once per computer (add --with-deps on Linux)
npm run check                    the built page in a real browser
BIG=0 npm run check              a quicker run, without the large tests
TARGET=https://rainetech.github.io/adek-parent-letters/ npm run check   the live page
```

On 5 December 2026 all 76 unit tests passed, and so did every browser check in a run with `BIG=0`.

### 8.3 Publishing

The workflow `.github/workflows/pages.yml` ("Test, build and deploy") has two jobs:

| Job | Runs on | What it does |
| --- | --- | --- |
| build | Every push to `main`, every pull request, every manual run | `npm ci`, `npm test`, `npm run build`, installs Chromium, `npm run check`, then uploads `dist/` as the Pages artifact |
| deploy | Every event except a pull request, after build passes | Deploys the artifact to GitHub Pages in the `github-pages` environment |

So a merge to `main` publishes, and a failing test or check stops the deploy. Pull requests run the build and checks
but never publish. A manual run ("Run workflow" in the Actions tab) deploys the branch you run it from, unless the
`github-pages` environment limits deployments to `main`: check that under Settings, Environments.

For publishing to work, Settings, Pages must have its source set to "GitHub Actions".

All runs share one queue (the `pages` concurrency group, which never cancels a run in progress). While one run is
going, only the newest waiting run is kept, so a pull request run started at the wrong moment can cancel a waiting run
for `main`. If a merge's run shows as cancelled, open it in the Actions tab and choose "Re-run all jobs".

GitHub Pages lets browsers cache the page for up to 10 minutes, so a new version can take that long to reach
everyone. Ask a school to reload the page if they need it sooner.

### 8.4 Previews

There are no preview addresses. To look at a branch before merging, either build it on your computer and open
`dist/index.html`, or open the pull request's workflow run and download the `github-pages` artifact, which holds the
built page as a tar file.

### 8.5 Rolling back

1. Find the commit that broke the page (`git log`).
2. `git revert <commit>` on a branch, open a pull request and merge. The workflow publishes the reverted page.
3. For a run that failed for a reason outside the code (a GitHub outage, a download that timed out), open the run in the Actions tab and choose "Re-run all jobs".

### 8.6 Database, secrets and backups

- There is no database, so there are no migrations and no data shared with other systems. The only link to anything else is the set of files that may be copied into a private platform (section 4.4).
- There are no secrets. The deploy uses GitHub's own short-lived token for Pages, which needs no setting from you. There is nothing to rotate.
- The repository is the backup: the templates, rules, content and code are all in git. Schools keep their own downloads.

### 8.7 Logs and monitoring

- The Actions tab shows every build and deploy, with the full output of the tests and the browser check.
- The page has no analytics and no error reporting, by design. You hear about problems only from schools, so ask them for the exact message on the page (section 9).
- `TARGET=<live address> npm run check` is the health check for the live page.

### 8.8 Things to avoid

- Committing real student data in any form: exports, marks files, screenshots, test fixtures, issue attachments. The repository is public. If it ever happens, deleting the file in a new commit is not enough: it stays in the git history, in forks and in pull request views. Make the repository private at once (Settings, General, "Change visibility"; this can take the live page down if your GitHub plan does not offer Pages for private repositories), remove the data from the history, and ask GitHub Support to purge cached views.
- Changing the rules, the activities or the letter wording here without making the same change in any private copy (section 4.4).
- Adding anything that loads from the network (a font, a script, an image by URL, analytics). The policy blocks it and the browser check fails on any request.
- Editing `dist/index.html` by hand.
- Em dashes in the site's own files: the build stops for most of them, and `src/routing.js` is not checked (section 8.1).
- Renaming a tag in a template, or a level in `percentile_bands`, without the matching code change.
- Editing `data/home_activities.json` by hand: the next import overwrites it.

## 9. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| The page shows but nothing responds (no sample data, no files read), or it says "This page needs JavaScript to read your files and build the letters." | JavaScript is off (the message), the browser is older than Chrome or Edge 120 or Safari 16, or the file has been altered so its script hash does not match | Use a current browser. Open the live address rather than a forwarded or edited copy. In the browser console, a Content-Security-Policy error means the file was changed: rebuild or reload from the live address |
| A school's letters use old thresholds or wording | They are using a copy of the page saved in an earlier window, or a cached copy within 10 minutes of a deploy | Ask them to open the live address and reload |
| "No MAP Growth results were found in these files. Add a Comprehensive Data File, or ASG and Class Profile CSV exports." | The files are not MAP Growth exports, or hold no Growth test scores for the window (only screening tests, for example) | Export the Comprehensive Data File, or ASG and Class Profile reports, as CSV, for the right term |
| "These files list students and classes but hold no results. Add AssessmentResults.csv from the same export." | Only `StudentsBySchool.csv` or `ClassAssignments.csv` was added | Add the whole zip, or `AssessmentResults.csv` |
| "<file>: no CSV files could be read from this zip, so it was not used." | The zip was re-packed, is password protected, or holds Excel files | Add the zip exactly as NWEA delivered it, or the CSV files from inside it |
| A file shows "Not recognised", with the note "not recognised as a MAP Growth export, so it was not used" | It has no student ID column, or its headings match no known MAP export | Check it is an ASG, Class Profile or data export file in CSV. Other files can stay; they are ignored |
| "Window" shows "Not found" | The term names in the files did not parse (the page expects names such as "Fall 2026-2027" or "Spring 2027") | Check the `TermName` or `TermTested` column. If NWEA has changed the format, update `parseTerm` in `src/nwea.js` and add a test |
| "The school marks file has no column for ..." | A required heading is missing or misspelt | Rename the column to the heading shown, or use "Download the template with your students filled in" and copy the marks across |
| Many students under "Tested, but not in the marks file", all held | The marks file uses a different ID from NWEA (for example the school system's ID) | Use the filled template from the page, which carries NWEA's IDs, or add the NWEA ID to the marks file |
| Students "Held for review" with "school mark below 65 but MAP at or above the 41st percentile" or "no school mark" | Real data: a low or missing mark next to an on-track MAP result. ADEK's guide has no letter for this | The school checks the mark. If it is right, the school decides what to send; if it was wrong, they fix the marks file and add it again |
| A note says "N row(s) from another window (...) were not used" | The files hold more than one term | Expected if older rows are in the export. Make sure the window shown is the one the school wants |
| "The downloads wait for your school details: ..." | A field in "Your school" is empty | Fill in every field. All six are printed on the letters |
| "That could not be made: No value for {{tag}}. Nothing was downloaded." | A template has a tag the code does not fill (a typo, or a new tag) | Fix the tag in the template, run `npm test`, rebuild and publish |
| "That could not be made: A letter could not be read back to join it into the class file. Nothing was downloaded." | A template edit removed the section properties Word keeps at the end of the body | Restore the template from git and make the edit again, saving as a normal .docx |
| "That could not be made: The download is too large for one zip file. ..." | More than 65,535 files or more than 4 GB in one zip | Download class by class with "Both (zip)" |
| A student has no booklet, with "No booklet: there are no home activities for this grade." | No activity set in `data/home_activities.json` matched the student's grade and subjects, for example after an import that left a set out | Run `npm test`: "the imported activities cover every subject, goal area and band for Grades 3 to 9" names the missing set. Import again from the dashboard |
| A booklet says the growth goal is agreed with the teacher | Spring results, files with no projection, or ASG files that already hold end scores | Expected in Spring. In Fall or Winter, check the export carries projected or typical growth (the Comprehensive Data File does) |
| A booklet's cover has no name, or a sentence starts "'s letter" or "is on track" with no name before it | The student's name is written in Arabic or another non-Latin script; the booklet's PDF fonts cover Western European text only and leave other scripts out. Nothing on the page warns about it | Use the Latin-script name in the files. The Word letters keep the name as written |
| Students counted as outside Grades 3 to 9 who are in those grades, with "Grade (blank) is outside Grades 3 to 9" under "No letter (other grades)" | Their grade is blank in the MAP files and in the marks file, so routing cannot place them | Fill in the `grade` column of the marks file and add it again |
| A school lost wording it typed on the page | The tab closed after some other download (any letter, booklet, class file, general letter or the wording file) had switched the warning off, or "Start again" or the sample data cleared it; typed wording is never stored | Ask schools to keep "Teacher wording to check (Excel)" as they go, and add it back under "Teacher wording file (optional)" if they need to start again |
| The logo is gone the next time | The logo was too large for the browser's storage, so only the colours were remembered | Use a smaller PNG or JPG; the page redraws it at up to 720 by 360 pixels |
| The build stops with "<file> contains an em dash" | An em dash in one of the site's own files | Replace it with a comma, colon or full stop |
| The browser check fails "no network request other than the page itself" | A change loads something from the network | Inline it at build time instead, or remove it |

## 10. Quick reference

### Pages and steps

| Step | Heading | Key labels |
| --- | --- | --- |
| 1 | "Your data" | "Drop your MAP files here", "Drop your school marks file here", "Make the letters for", "See it working with sample data", "Teacher wording file (optional)" |
| 2 | "Your school" | "Details for the letters", "Your school's look" |
| 3 | "Check the letters" | Count tiles, "Before you print", filters "Letter", "Grade", "Class", "Wording", the student panel ("Why this letter", "What the letter says", "Save wording", "Go back to the draft", "Home learning booklet") |
| 4 | "Print and send" | "Make a booklet for", "It runs for", "Download everything (zip)", "Class by class", "For all families", "For your records and your teachers", "Letter log (Excel)", "Teacher wording to check (Excel)", "Start again" |

### Key files

| Path | What it is |
| --- | --- |
| `src/app.js`, `src/page.html`, `src/styles.css` | The page |
| `src/nwea.js`, `src/mapfiles.js` | Reading the MAP files |
| `src/prepare.js`, `src/routing.js` | Joining, drafting, routing |
| `src/letters.js`, `src/zipwriter.js`, `src/excel.js` | Word files, class files, zip, letter log |
| `src/booklet.js`, `src/homeplan.js` | The booklets |
| `src/brand.js` | The school's look |
| `data/letter_rules.json` | The rules |
| `templates/` | The letters |
| `build/build.mjs`, `build/check-site.mjs` | Build and browser check |
| `tools/` | Import activities, rebuild the data export sample, render samples |
| `.github/workflows/pages.yml` | Test, build and deploy |

### Useful checks

There is no database, so there are no SQL checks. These answer the same kind of question:

```
npm test                                         do the rules, reading and output still hold?
TARGET=https://rainetech.github.io/adek-parent-letters/ npm run check   is the live page healthy?
git log --oneline -- data/letter_rules.json      when did the rules last change?
git log --oneline -- templates/                  when did the letters last change?
node -e "const h=require('./data/home_activities.json');console.log(Object.values(h.sets).filter(s=>!s.reviewed).length,'of',Object.keys(h.sets).length,'activity sets unreviewed')"
```
