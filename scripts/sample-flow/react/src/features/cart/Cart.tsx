import { found } from '../search/found';

/** The cart: one feature reaching into another. */
export function Cart() {
  return <p>{found().length} items found</p>;
}
