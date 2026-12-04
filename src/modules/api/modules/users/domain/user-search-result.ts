/** Lo único que otra persona puede ver de una cuenta al buscarla por handle */
export interface UserSearchResult {
  id: string;
  handle: string;
  displayName: string;
  photo?: string;
}
