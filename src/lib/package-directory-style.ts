/** The directory is self-contained so the sandbox can keep its existing policy. */
export const packageDirectoryStyle = `
*{box-sizing:border-box}
body{margin:0;background:var(--color-bg);color:var(--color-text);font:var(--type-body)}
main{inline-size:min(calc(var(--control-lg) * 24),100%);margin-inline:auto;padding:var(--space-8) var(--space-6)}
h1{margin:0;font:var(--type-title-2);overflow-wrap:anywhere}
header p{margin:var(--space-2) 0 0;color:var(--color-text-secondary);font:var(--type-small)}
.toolbar{display:flex;align-items:center;justify-content:space-between;gap:var(--space-4);margin-block-end:var(--space-5)}
.actions{display:flex;gap:var(--space-2);flex-wrap:wrap}
button{font:var(--type-body-strong);color:var(--color-text);background:var(--color-bg-raised);border:1px solid var(--color-border);border-radius:var(--radius-sm);min-block-size:var(--control-md);padding:0 var(--space-3);cursor:pointer}
button:hover,summary:hover,a.file-row:hover{background:var(--color-bg-hover)}
:focus-visible{outline:2px solid var(--color-focus-outline);outline-offset:2px}
.tree{border:1px solid var(--color-border-subtle);border-radius:var(--radius-lg);padding:var(--space-2);background:var(--color-bg-raised)}
ul{list-style:none;margin:0;padding:0}
ul ul{margin-inline-start:var(--space-3);padding-inline-start:var(--space-4);border-inline-start:1px solid var(--color-border-subtle)}
summary,.file-row{display:flex;align-items:center;gap:var(--space-2);min-block-size:var(--control-lg);padding:var(--space-2);border-radius:var(--radius-sm)}
summary{cursor:pointer;list-style:none;font:var(--type-body-strong)}
summary::-webkit-details-marker{display:none}
.chevron,.icon{width:var(--icon-md);height:var(--icon-md);flex:none;color:var(--color-text-secondary)}
details[open]>summary>.chevron{transform:rotate(90deg)}
.file-row{padding-inline-start:var(--space-8);text-decoration:none;color:inherit}
.name{min-inline-size:0;overflow-wrap:anywhere}
a.file-row .name{text-decoration:underline;text-decoration-color:var(--color-border);text-underline-offset:var(--space-1)}
a.file-row:hover .name{text-decoration-color:currentColor}
small{margin-inline-start:auto;padding-inline-start:var(--space-2);flex:none;color:var(--color-text-secondary);font:var(--type-small);font-variant-numeric:tabular-nums;white-space:nowrap}
.empty{padding:var(--space-2) var(--space-8);color:var(--color-text-secondary);font:var(--type-small)}
@media(max-width:720px){
  main{padding:var(--space-6) var(--space-4)}
  .toolbar{align-items:flex-start;flex-direction:column}
  button,summary,.file-row{min-block-size:calc(var(--control-lg) + var(--space-1))}
  ul ul{padding-inline-start:var(--space-2)}
}
`;
