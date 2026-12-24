<script setup lang="ts">
defineProps<{ slug: string }>()
</script>

<template>
  <svg viewBox="0 0 100 100" fill="none" stroke="#24263e" stroke-width="3.1"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <g v-if="slug === 'ebike-parking-jam'">
      <rect width="100" height="100" fill="#a1e7d7" stroke="none" />
      <path d="M-5 78 106 42v58H-5" fill="#70cdbf" stroke="none" />
      <path d="m5 89 16-5m48-15 25-8M8 38h15m-11-8h16" stroke="#fffdf1" />
      <g transform="rotate(-10 50 50)">
        <g fill="#393952">
          <circle cx="25" cy="70" r="11" /><circle cx="76" cy="70" r="11" />
        </g>
        <path d="M25 70h.1M76 70h.1" stroke="#fff" stroke-width="8" />
        <path d="M76 65 64 26H52" stroke-width="5" />
        <path d="M11 63q0-18 25-18l10 15h9Q67 44 59 34l11-2 8 24q-10 0-14 13H13z" fill="#ffbc32" />
        <path d="M17 59q4-8 15-7m32-13 3 8" stroke="#fff6b6" />
        <rect x="16" y="39" width="30" height="8" rx="4" fill="#fc735e" />
        <rect x="62" y="20" width="15" height="14" rx="5" fill="#fff6b6" />
        <path d="m83 22 6-4m-5 11 6 2" />
      </g>
    </g>
    <g v-else-if="slug === 'fruit-merge'">
      <rect width="100" height="100" fill="#ffe2aa" stroke="none" />
      <circle cx="35" cy="44" r="24" fill="#50be80" />
      <path d="M30 22Q13 45 34 65M39 22q20 16 7 39M35 24l2 35" stroke="#23825a" stroke-width="5" />
      <path d="M34 19q-4-9-13-6m13 6q1-11 10-11" />
      <g transform="rotate(-19 56 57)">
        <path d="M19 44h74a37 37 0 0 1-74 0Z" fill="#60cf86" />
        <path d="M25 44h62a31 31 0 0 1-62 0Z" fill="#ff655a" stroke="#fff4bb" stroke-width="4" />
        <path d="M19 44h74M41 52v3m30-3v3m-17-4q2 4 5 0" />
        <path d="M38 60h4m28 0h4" stroke="#ffbeb2" />
        <path d="M46 66h.1M57 69h.1M67 66h.1" />
      </g>
      <path d="m74 9 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="#fff" stroke="none" />
    </g>
    <g v-else-if="slug === 'sheep-stack'">
      <rect width="100" height="100" fill="#d6ee95" stroke="none" />
      <path d="M0 70q46-26 100-8v38H0" fill="#b3d86b" stroke="none" />
      <g transform="rotate(-10 50 50)">
        <rect x="17" y="22" width="66" height="68" rx="13" fill="#82ad52" />
        <rect x="17" y="14" width="66" height="68" rx="13" fill="#fff8dc" />
        <path d="M36 53q-17-14-10 2 4 8 10 3m28-5q17-14 10 2-4 8-10 3" fill="#665366" />
        <rect x="34" y="34" width="32" height="36" rx="15" fill="#665366" />
        <path d="M31 46q-8-11 5-13 1-10 12-7 9-7 15 3 14 1 8 14-5 8-14 3-7 6-13 0-8 5-13 0Z" fill="#fff" />
        <path d="M43 55v2m14-2v2m-9 5h4" stroke="white" />
      </g>
    </g>
    <g v-else>
      <rect width="100" height="100" fill="#282456" stroke="none" />
      <path d="M0 80 100 22M0 30l100 45" stroke="#54478e" stroke-width="2" />
      <g transform="rotate(-22 50 50)">
        <path d="M0 39h31M14 50h22M0 61h34" stroke="#6ee9fa" stroke-width="4" />
        <path d="M29 50v10a29 15 0 0 0 58 0V50" fill="#813eb1" stroke="#fa8ccf" />
        <ellipse cx="58" cy="50" rx="29" ry="15" fill="#ec579e" stroke="#ffd7e7" />
        <path d="M44 49V32a14 7 0 0 1 28 0v17a14 7 0 0 1-28 0Z" fill="#4593e6" stroke="#b0f9ff" />
        <ellipse cx="58" cy="32" rx="14" ry="7" fill="#69e5ff" stroke="#edffff" />
      </g>
      <path d="M19 19v12m-6-6h12m53 48v10m-5-5h10" stroke="#f6dfff" />
    </g>
  </svg>
</template>
