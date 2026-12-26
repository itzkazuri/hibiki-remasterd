export {
  compactSearchText,
  foldSearchText,
  loosenLatinText,
} from "./normalize";
export { editDistanceWithin, maxSearchEditDistance } from "./fuzzy";
export { romanizeSearchVariants } from "./transliterate";
export {
  createSearchDocument,
  getSearchDocument,
  matchesSearchDocument,
  matchesSearchText,
  prepareSearchQuery,
  searchQueryVariants,
  type PreparedSearchQuery,
  type PreparedSearchTerm,
  type SearchDocument,
  type SearchForm,
} from "./match";
