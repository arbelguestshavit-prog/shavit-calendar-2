/**
 * Nightly backup of the Shavit bookings calendar to YOUR Google Drive.
 * Runs inside your own Google account (script.google.com), so no Google keys are kept anywhere else.
 *
 * One-time setup (about 3 minutes):
 *   1. script.google.com > New project > paste this whole file instead of what is there > Save.
 *   2. Project Settings (gear) > Script Properties > Add:
 *        BACKUP_URL    https://shavit-calendar.pages.dev/api/backup/download
 *        BACKUP_TOKEN  the same long secret you saved in Cloudflare as BACKUP_TOKEN
 *   3. Back in the editor choose the function "setup" and press Run. Google asks for permission
 *      (Drive + outside connection): allow. It makes the folder, a first backup and the nightly timer.
 *
 * Every night between 02:00 and 03:00 (Israel time) a file shavit-backup-YYYY-MM-DD.json is saved
 * in the folder "גיבוי יומן שביט". Only the newest 30 are kept, older ones go to the Drive trash.
 * If a backup fails, Google emails you (the timer's failure notice).
 */
var FOLDER_NAME = 'גיבוי יומן שביט';
var KEEP = 30;

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'nightlyBackup') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('nightlyBackup').timeBased().everyDays(1).atHour(2).inTimezone('Asia/Jerusalem').create();
  nightlyBackup();
}

function folder_() {
  var it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

function nightlyBackup() {
  var p = PropertiesService.getScriptProperties();
  var url = p.getProperty('BACKUP_URL'), token = p.getProperty('BACKUP_TOKEN');
  if (!url || !token) throw new Error('Missing BACKUP_URL or BACKUP_TOKEN in Script Properties');
  var res = UrlFetchApp.fetch(url, { headers: { 'x-shavit-backup': token }, muteHttpExceptions: true, followRedirects: false });
  if (res.getResponseCode() !== 200) throw new Error('Backup download failed: HTTP ' + res.getResponseCode());
  var text = res.getContentText('UTF-8');
  var data = JSON.parse(text); // make sure it is a real, complete backup before saving
  if (data.kind !== 'shavit-calendar-backup' || !data.tables || !data.tables.bookings) throw new Error('Not a calendar backup');
  var day = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd');
  var f = folder_();
  var name = 'shavit-backup-' + day + '.json';
  var same = f.getFilesByName(name);
  while (same.hasNext()) same.next().setTrashed(true); // a re-run the same day replaces that day's file
  f.createFile(name, text, 'application/json');
  cleanup_(f);
}

function cleanup_(f) {
  var files = [], it = f.getFiles();
  while (it.hasNext()) {
    var x = it.next();
    if (/^shavit-backup-\d{4}-\d{2}-\d{2}\.json$/.test(x.getName())) files.push(x);
  }
  files.sort(function (a, b) { return b.getName() < a.getName() ? -1 : 1; }); // newest first (date in the name)
  files.slice(KEEP).forEach(function (x) { x.setTrashed(true); });
}
