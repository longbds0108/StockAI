/** Landing page photos: a wide crop and one for phones. Sources and licences: public/images/warehouse/CREDITS.md */
const at = (name: string, width: number, height: number, phoneHeight: number, phoneWidth = 1000) => ({
  wide: { src: `/images/warehouse/${name}.jpg`, width, height },
  phone: { src: `/images/warehouse/${name}-mobile.jpg`, width: phoneWidth, height: phoneHeight },
});
export const PHOTOS = {
  hero: at("storeroom-hero", 2400, 1280, 1135),
  empty: at("empty-shelf", 1800, 1426, 732),
  counting: at("counting-stock", 1500, 1167, 689),
  delivery: at("delivery-check", 1600, 1111, 720),
  trolley: at("boxes-on-trolley", 1600, 1170, 791),
  full: at("full-shelves", 1920, 1017, 1208, 998),
};
export type Photo = (typeof PHOTOS)[keyof typeof PHOTOS];
