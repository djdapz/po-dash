/**
 * Siena PO Feeding Log — Auto-Save Google Form Edit URLs
 *
 * Setup (takes ~1 minute):
 * 1. Open your Google Sheet ("Form Responses 1") -> Extensions -> Apps Script.
 * 2. Delete any placeholder code and paste this entire file, then Save (Cmd+S).
 * 3. (Optional) Select "backfillAllEditUrls" in the toolbar dropdown and click Run
 *    once to authorize and add Edit URLs to all existing rows.
 * 4. Click Triggers (clock icon on left) -> "+ Add Trigger":
 *      - Choose which function to run: onFormSubmit
 *      - Select event source:          From spreadsheet
 *      - Select event type:            On form submit
 *      - Click Save.
 *
 * That's it! Every new submission (from log.html or Google Forms) will automatically
 * get its "Edit URL" saved in the sheet, enabling 1-tap Edit links across all devices.
 */

var EDIT_URL_HEADER = 'Edit URL';

function getOrCreateEditUrlColumn_(sheet) {
  var lastCol = Math.max(1, sheet.getLastColumn());
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  for (var i = 0; i < headers.length; i++) {
    var h = String(headers[i] || '').trim().toLowerCase();
    if (h === 'edit url' || h === 'edit link' || h === 'edit response url') {
      return i + 1;
    }
  }
  var newCol = lastCol + 1;
  sheet.getRange(1, newCol).setValue(EDIT_URL_HEADER);
  return newCol;
}

function getLinkedForm_(sheet) {
  var formUrl = sheet.getFormUrl();
  if (!formUrl) {
    throw new Error('This sheet is not linked to a Google Form. Run on the "Form Responses 1" tab.');
  }
  return FormApp.openByUrl(formUrl);
}

function findMatchingResponseUrl_(responses, targetDate) {
  if (!responses || !responses.length || !(targetDate instanceof Date)) return '';
  var targetMs = targetDate.getTime();
  var bestResp = null;
  var bestDiff = Infinity;

  for (var i = responses.length - 1; i >= 0; i--) {
    var respMs = responses[i].getTimestamp().getTime();
    var diff = Math.abs(respMs - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestResp = responses[i];
    }
    // Responses are chronological; stop early once we've passed well before targetMs
    if (respMs < targetMs - 60000) break;
  }

  // Allow up to 15 seconds difference between Form timestamp and Sheet timestamp
  if (bestResp && bestDiff <= 15000) {
    return bestResp.getEditResponseUrl();
  }
  return '';
}

/**
 * Installable trigger: runs automatically on every new Google Form submission.
 */
function onFormSubmit(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  var row = e.range.getRow();
  var editCol = getOrCreateEditUrlColumn_(sheet);

  // Skip if already populated (e.g., user edited an existing response)
  if (sheet.getRange(row, editCol).getValue()) return;

  var form = getLinkedForm_(sheet);
  var responses = form.getResponses();
  if (!responses.length) return;

  var tsCell = sheet.getRange(row, 1).getValue();
  var editUrl =
    tsCell instanceof Date
      ? findMatchingResponseUrl_(responses, tsCell)
      : '';

  // Fallback to the latest response if timestamp wasn't parsed as a Date
  if (!editUrl) {
    editUrl = responses[responses.length - 1].getEditResponseUrl();
  }

  if (editUrl) {
    sheet.getRange(row, editCol).setValue(editUrl);
  }
}

/**
 * Run once manually from Apps Script to backfill Edit URLs for all existing rows.
 */
function backfillAllEditUrls() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  var sheet = null;
  for (var s = 0; s < sheets.length; s++) {
    if (sheets[s].getFormUrl()) {
      sheet = sheets[s];
      break;
    }
  }
  if (!sheet) {
    throw new Error('Could not find a form-linked responses sheet in this spreadsheet.');
  }

  var form = getLinkedForm_(sheet);
  var responses = form.getResponses();
  var editCol = getOrCreateEditUrlColumn_(sheet);
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  var timestamps = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  var existingUrls = sheet.getRange(2, editCol, lastRow - 1, 1).getValues();
  var updates = [];
  var filled = 0;

  for (var r = 0; r < timestamps.length; r++) {
    var existing = String(existingUrls[r][0] || '').trim();
    if (existing) {
      updates.push([existing]);
      continue;
    }
    var ts = timestamps[r][0];
    var url = ts instanceof Date ? findMatchingResponseUrl_(responses, ts) : '';
    if (url) filled++;
    updates.push([url]);
  }

  sheet.getRange(2, editCol, updates.length, 1).setValues(updates);
  Logger.log('Backfilled ' + filled + ' Edit URL(s) into column ' + editCol + '.');
}
