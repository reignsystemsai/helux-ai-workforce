'use strict';

const approvedItems = new Map([
  ['prephub-sign-in', {
    label:'the PREPHUB sign-in link',
    body:'From DPA Help Center, as requested: https://www.dpahelpcenter.com/prephub/',
  }],
]);

function resolveText(brief) {
  if (brief?.item && !Object.hasOwn(brief, 'message')) return approvedItems.get(brief.item) || null;
  if (!brief?.item && typeof brief?.message === 'string' && brief.message.trim() &&
      brief.message.length <= 1600 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(brief.message)) {
    return {label:'your text message',body:brief.message};
  }
  return null;
}

module.exports = {resolveText};
