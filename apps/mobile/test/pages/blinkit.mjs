// SEEN: a modal covers the location bar; a script click on the bar opens the sheet.
// GUESS: the manual control may open that same sheet or only close the modal.
export function page({
  manualOpens = true,
  popup = true,
  appSheet = true,
  rows = [],
} = {}) {
  return `<!doctype html><html><head><style>
    .overlay { position:fixed; inset:0; background:white; z-index:2 }
    .app-sheet { position:fixed; inset:50% 0 0; background:white; z-index:4 }
    .sheet { position:fixed; inset:30% 0 0; background:white; z-index:3 }
  </style></head><body>
  <div class="LocationBar__Container"><div class="LocationBar__Subtitle">Location</div></div>
  ${appSheet ? '<aside class="app-sheet"><button>Download the app now</button><button id="continue">Continue on web</button><button id="close-app">X</button></aside>' : ""}
  ${popup ? '<div role="dialog" aria-modal="true" class="overlay GetLocationModal__GetLocationContainer"><div class="GetLocationModal__LocationContainer"><button>Use my location</button><button id="manual">Select manually</button></div></div>' : ""}
  <script>
    const rows = ${JSON.stringify(rows).replaceAll("<", "\\u003c")};
    const bar = document.querySelector('.LocationBar__Container');
    document.querySelectorAll('#continue, #close-app').forEach(button => button.onclick = () => document.querySelector('.app-sheet').remove());
    function openSheet() {
      document.querySelector('.overlay')?.remove();
      document.querySelector('.sheet')?.remove();
      const sheet = document.createElement('div');
      sheet.className = 'sheet LocationModal';
      sheet.innerHTML = '<input class="LocationSearchBox__InputSelect" name="select-locality" placeholder="search delivery location"><div class="LocationInputV1__LocationDetectButton"></div><div id="results"></div>';
      document.body.append(sheet);
      sheet.querySelector('input').addEventListener('input', e => {
        const results = sheet.querySelector('#results');
        results.replaceChildren();
        if (!e.target.value) return;
        rows.forEach(place => {
          const row = document.createElement('div');
          row.className = 'LocationSearchList__LocationListContainer';
          const detail = document.createElement('div');
          detail.className = 'LocationSearchList__LocationDetailContainer';
          const label = document.createElement('div');
          label.className = 'LocationSearchList__LocationLabel';
          label.textContent = place.area;
          const country = document.createElement('div');
          country.textContent = 'Sector 7, ' + place.city + ', ' + place.state + ', India';
          detail.append(label, country); row.append(detail); results.append(row);
          row.onclick = () => {
            bar.querySelector('.LocationBar__Subtitle').textContent = [place.area, 'Sector 7', place.city, place.state.slice(0, 3) + '…'].join(', ');
            sheet.remove(); document.querySelector('.overlay')?.remove();
            const banner = document.createElement('div'); banner.className = 'DownloadAppHeader__BannerContainer';
            banner.innerHTML = '<div class="DownloadAppHeader__CloseButton" role="button" aria-label="Close banner"></div><button class="DownloadAppHeader__UseAppButton"></button>';
            document.body.prepend(banner); banner.firstElementChild.onclick = () => banner.remove();
          };
        });
      });
    }
    bar.onclick = openSheet;
    document.querySelector('#manual')?.addEventListener('click', () => {
      if (${manualOpens}) openSheet(); else document.querySelector('.overlay')?.remove();
    });
  </script></body></html>`;
}
