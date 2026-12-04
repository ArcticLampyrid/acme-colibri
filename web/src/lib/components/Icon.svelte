<script lang="ts">
  const paths = {
    add: "M8 2v12M2 8h12",
    close: "M3.5 3.5l9 9M12.5 3.5l-9 9",
    copy: "M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3",
    view: "M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8zM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
    viewOff: "M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8zM2 14L14 2",
    check: "M2.5 8.5l3.5 3.5 7.5-8",
    chevronDown: "M3 6l5 5 5-5",
    renew: "M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3",
  } as const;

  interface Props {
    name: keyof typeof paths;
  }

  let { name }: Props = $props();
</script>

<svg class="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
  <path d={paths[name]} fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="square" />
</svg>
