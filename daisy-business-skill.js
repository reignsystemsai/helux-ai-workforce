'use strict';
// Daisy's business-associate call skill sheet. The authoritative text lives in docs/daisy-business-calls-skill-sheet.md.
module.exports=require('fs').readFileSync(require('path').join(__dirname,'docs','daisy-business-calls-skill-sheet.md'),'utf8');
