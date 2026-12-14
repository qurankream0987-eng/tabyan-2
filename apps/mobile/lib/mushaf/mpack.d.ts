/** Mushaf data pack, registered as a Metro asset (metro.config.js assetExts); require() gives an asset id. */
declare module "*.mpack" {
  const asset: number;
  export default asset;
}
