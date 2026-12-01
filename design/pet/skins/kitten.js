/**
 * 示例皮肤「小猫」：证明换一款宠物只要写这一个文件。
 * 和团子同一块身体，加两只耳朵（画在身体后面）和三根胡须（画在脸前面），换一套暖色。
 * 天线挪到两耳之间偏后，眼睛和嘴不动。
 */
window.DeskmatePet.register({
  id: "kitten",
  name: "小猫",
  back: `<path class="pet-ear" d="M9.6 17.5 8.4 7.6c-.1-.9.9-1.5 1.6-.9l6.6 5.4z"/>
<path class="pet-ear" d="M30.4 17.5l1.2-9.9c.1-.9-.9-1.5-1.6-.9l-6.6 5.4z"/>
<path class="pet-ear-inner" d="M10.8 14.6 10.2 9.6l3.6 3z"/>
<path class="pet-ear-inner" d="M29.2 14.6l.6-5-3.6 3z"/>`,
  body: `<path class="pet-body" d="M8 22C8 13.2 13.2 9 20 9s12 4.2 12 13v5c0 3.7-2.6 6-6.2 6H14.2C10.6 33 8 30.7 8 27z"/>
<path class="pet-shade" d="M8 25.6c0 3.4 2.6 5.6 6.2 5.6h11.6c3.6 0 6.2-2.2 6.2-5.6V27c0 3.7-2.6 6-6.2 6H14.2C10.6 33 8 30.7 8 27z"/>`,
  front: `<path class="pet-whisker" d="M5.6 24.6l4.6.6M5.8 27.4l4.4-.6M34.4 24.6l-4.6.6M34.2 27.4l-4.4-.6"/>`,
  layout: {
    antenna: [20, 9.6],
  },
  colors: {
    body: "#ffd9a8",
    shade: "#e9a866",
    ink: "#2a1d14",
    cheek: "#ff8a8a",
  },
});
