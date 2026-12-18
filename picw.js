// ページの絵の控え（v1.0.97）：画面のページの絵（canvas）を PNG に縮めて持っておく・戻すのを、画面とは別の流れで行う。
// 画面の流れで PNG にすると大きな絵で Edge 0.3 秒・iPad 2〜4 秒止まっていた（v1.0.96 で控えをやめた理由）ので、ここで行う。
// enc：ImageBitmap → PNG の Blob ／ dec：Blob → ImageBitmap
'use strict';
self.onmessage = async e => {
  const {id, op, bm, blob} = e.data;
  try {
    if (op === 'enc'){
      const oc = new OffscreenCanvas(bm.width, bm.height), c = oc.getContext('2d');
      c.drawImage(bm, 0, 0); bm.close();
      const b = await oc.convertToBlob({type: 'image/png'});
      oc.width = oc.height = 0;
      self.postMessage({id, blob: b});
    } else if (op === 'dec'){
      const b = await createImageBitmap(blob);
      self.postMessage({id, bm: b}, [b]);
    }
  } catch (err){ self.postMessage({id, err: String(err)}); }
};
