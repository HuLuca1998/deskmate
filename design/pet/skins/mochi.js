/**
 * 默认皮肤「团子」：圆顶、平底的小团子。其它皮肤照这份的写法来（docs/rules/11-assets.md §2）。
 * 身体占画布 x 8–32、y 9–33，底边在基线 y=33 上。
 */
window.DeskmatePet.register({
  id: "mochi",
  name: "团子",
  // 身体：主体 + 底部一道暗边，让它看起来是立在桌上的，不是贴纸
  body: `<path class="pet-body" d="M8 22C8 13.2 13.2 9 20 9s12 4.2 12 13v5c0 3.7-2.6 6-6.2 6H14.2C10.6 33 8 30.7 8 27z"/>
<path class="pet-shade" d="M8 25.6c0 3.4 2.6 5.6 6.2 5.6h11.6c3.6 0 6.2-2.2 6.2-5.6V27c0 3.7-2.6 6-6.2 6H14.2C10.6 33 8 30.7 8 27z"/>`,
  // 位置都用默认的
  colors: {
    body: "#f5f5fa",
    shade: "#c9cbdb",
    ink: "#17181f",
    cheek: "#ff9fb4",
  },
});
