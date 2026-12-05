/**
 * EmDash live content collections.
 *
 * All EmDash content types are served through the single `_emdash` collection.
 * Query specific types with `getEmDashCollection()` and `getEmDashEntry()`.
 */
import { defineLiveCollection } from 'astro:content';
import { emdashLoader } from 'emdash/runtime';

export const collections = {
  _emdash: defineLiveCollection({ loader: emdashLoader() }),
};
