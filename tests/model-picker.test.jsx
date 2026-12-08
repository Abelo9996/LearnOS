import { expect, it } from 'vitest';
import { pickerChoices } from '../src/components/ModelPicker';

const models = [
  { id: 'claude-code/sonnet', subscription: true, free: false },
  { id: 'example/free', free: true },
  { id: 'example/paid', free: false },
];

it('offers only catalogued free models while the free filter is active', () => {
  for (const query of ['sonnet', 'example/paid', 'unknown/model', '']) {
    const choices = pickerChoices(models, { freeOnly: true, allowCustom: true, query });
    expect(choices.models).toEqual([models[1]]);
    expect(choices.customSlug).toBeNull();
  }
});

it('keeps subscription and custom choices available in the unfiltered catalog', () => {
  const options = { freeOnly: false, allowCustom: true, query: ' unknown/model ' };
  expect(pickerChoices(models, options)).toEqual({ models, customSlug: 'unknown/model' });
  expect(pickerChoices(models, { ...options, query: 'example/paid' }).customSlug).toBeNull();
  expect(pickerChoices(models, { ...options, allowCustom: false }).customSlug).toBeNull();
});
