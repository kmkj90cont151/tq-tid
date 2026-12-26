'use strict';

const SETAGAYA_LINE_ID = 26007;

function checkSnapshot(snapshot, wasPresent = false) {
  if (!Array.isArray(snapshot?.trains)) {
    return {present: wasPresent, notify: false, status: 'データ取得失敗'};
  }

  const present = snapshot.trains.some(train =>
    Number(train?.line_id) === SETAGAYA_LINE_ID &&
    (train.operation_number === 0 || train.operation_number === '0')
  );
  return {
    present,
    notify: present && !wasPresent,
    status: present ? '運用番号0あり' : '運用番号0なし'
  };
}

module.exports = {checkSnapshot};

if (require.main === module) {
  const assert = require('node:assert/strict');
  const setagaya = operation_number => ({line_id: SETAGAYA_LINE_ID, operation_number});
  const samples = [
    {label: '通常運用・別路線に0', trains: [setagaya(12), {line_id: 26001, operation_number: 0}]},
    {label: '0が初出現', trains: [setagaya(0), setagaya(12)]},
    {label: '0が継続', trains: [setagaya(0)]},
    {label: '取得失敗'},
    {label: '取得復帰・0が継続', trains: [setagaya(0)]},
    {label: '0が消失', trains: [setagaya(null), setagaya(''), setagaya(12)]},
    {label: '0が再出現（文字列）', trains: [{line_id: '26007', operation_number: '0'}]},
    {label: '再出現後も0が継続', trains: [setagaya(0)]}
  ];

  let present = false;
  const notifiedAt = [];
  for (const [index, sample] of samples.entries()) {
    const result = checkSnapshot(sample, present);
    present = result.present;
    console.log(`${index + 1}. ${sample.label} → ${result.status}`);
    if (result.notify) {
      notifiedAt.push(index + 1);
      console.log('   [通知（試作）] 世田谷線で運用番号0を検知しました');
    }
  }
  assert.deepEqual(notifiedAt, [2, 7]);
  console.log('確認OK：初出現と再出現の2回だけ通知');
}
