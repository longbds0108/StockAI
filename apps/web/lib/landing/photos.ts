/** Landing page photos: a wide crop and, where the layout differs, one for phones. Sources and licences: public/images/warehouse/CREDITS.md */
const file = (name: string, width: number, height: number) => ({ src: `/images/warehouse/${name}.jpg`, width, height });
const pair = (name: string, width: number, height: number, phoneWidth: number, phoneHeight: number) => ({ wide: file(name, width, height), phone: file(`${name}-mobile`, phoneWidth, phoneHeight) });

export const PHOTOS = {
  storeroom: file("storeroom", 1000, 1135),
  eggs: file("egg-shelf", 800, 1036),
  empty: pair("empty-shelf", 1800, 1426, 1000, 732),
  counting: pair("counting-stock", 1500, 1167, 1000, 689),
  delivery: pair("delivery-check", 1600, 1111, 1000, 720),
  trolley: pair("boxes-on-trolley", 1600, 1170, 1000, 791),
  shelves: pair("storeroom-shelves", 1531, 1438, 904, 1206),
};
export type Photo = ReturnType<typeof pair>;
