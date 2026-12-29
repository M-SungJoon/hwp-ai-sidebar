import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyProposalCategory } from '../ui/proposal-category.js';

const cat = (find, replace) => classifyProposalCategory({ type: 'replace', find, replace });

function check(expected, pairs) {
  for (const [a, b] of pairs) assert.equal(cat(a, b), expected, `${a} → ${b}`);
}

test('값·소수점·부호가 바뀌면 단위나 문장 길이와 관계없이 수치로 분류한다', () => {
  check('number', [
    ['46㎍/㎥', '44㎍/㎥'],
    ['농도 46㎍/㎥', '농도 44㎍/㎥'],
    ['소음도는 65 dB', '소음도는 56 dB'],
    ['평균 3.5배', '평균 35배'],
    ['1,200대', '1.200대'],
    ['(-5.2)', '(5.2)'],
    ['증감률 −3%', '증감률 3%'],
    ['2025-12-01', '2025-12-10'],
    ['PM10', 'PM2.5'],
    ['1,000 m', '1 km'],
    ['사업지구 주변 대기질 농도는 연평균 46㎍/㎥로 조사되었다.', '사업지구 주변 대기질 농도는 연평균 44㎍/㎥로 조사되었다.'],
  ]);
});

test('값이 같고 표기만 바뀐 것은 수치로 분류하지 않는다', () => {
  check('symbol', [
    ['65 dB', '65 ㏈'],
    ['1200대', '1,200대'],
    ['10-20', '10~20'],
    ['5%-10%', '5%~10%'],
    ['2025-12-01', '2025.12.01'],
    ['2025.12', '2025-12'],
    ['100 m2', '100 ㎡'],
    ['㏈/㎩2s', '㏈ re 1 μ㎩²·s'],
  ]);
  check('spacing', [['3 %', '3%'], ['제2장', '제 2장']]);
  check('word', [['CO2 배출', 'CO₂ 배출'], ['보도자료', '보도자료은'], ['', '등']]);
  check('sentence', [['조사하였다.', '조사를 실시하였다.']]);
  assert.equal(classifyProposalCategory({ type: 'table' }), 'structure');
});
