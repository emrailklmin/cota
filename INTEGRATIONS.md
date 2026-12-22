# Use Cota with other measuring tools

Cota is developed with a **Bosch PLR 50 C** laser. Other Bosch GLM and PLR models that use the same Bluetooth messages may work, but have not been tested. You are free to connect anything else.

## Without any code
- **Type or paste.** Every number can be typed, and **Paste rows…** takes `x, y, z` lists or lengths such as `A B 2400`.
- **Tools that act as a keyboard.** Some lasers and calipers can type their reading into the field you have marked.
- **Files.** Total stations, scanners and apps can usually export XYZ, CSV, PLY, LAS, DXF or STEP. Drop the file on the 3D view.

## With a few lines of code
Everything goes through one function:

```js
cota.reading({ mm: 4215.5 })                                   // a distance
cota.reading({ mm: 4215.5, tilt: -3.2, name: 'My laser' })     // with tilt, in degrees
```

It does the same as a press on the Bosch laser. The reading lands in the marked cell under **Trilateration**, and the mark moves to the next one. While the tripod calibration is open, it goes there instead.

| Field | Meaning |
|---|---|
| `mm` | Distance along the beam in millimetres, whatever unit the project uses. Required. |
| `tilt` | Degrees from level, up is positive. With a tilt, Cota stores the horizontal length, unless **Beam length** is chosen. |
| `name` | Shown in messages and kept with the reading. |
| `offset` | Millimetres to add, for example from the tool's edge to the centre of the tripod. 0 when left out. The offset set for the Bosch laser is not used. |

It returns `true` when the reading was stored, and throws an error when the numbers make no sense. Try it in the browser's console with a project open.

### A Bluetooth tool
Save this as `my-laser.js` next to `index.html`, fill in what your tool's manual says, and add `<script type="module" src="./my-laser.js"></script>` at the end of `index.html`. Bluetooth needs Chrome or Edge, and a click to start.

```js
const SERVICE = '0000xxxx-…', VALUE = '0000xxxx-…';     // from the tool's documentation

const button = Object.assign(document.createElement('button'), { className: 'btn', textContent: 'Connect my laser' });
document.getElementById('lzConnect').after(button);

button.onclick = async () => {
  const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });
  const server = await device.gatt.connect();
  const value = await (await server.getPrimaryService(SERVICE)).getCharacteristic(VALUE);
  value.addEventListener('characteristicvaluechanged', e => {
    const metres = e.target.value.getFloat32(0, true);  // depends on the tool
    cota.reading({ mm: metres * 1000, name: 'My laser' });
  });
  await value.startNotifications();
};
```

### The Bosch code
`laser.js` reads the messages of the PLR 50 C. The connection itself is in `index.html`, under "Bosch laser". The layout follows Bosch's "MT connectivity protocol, LRF command set 2.5.0".

If you get another tool working, a pull request is welcome. Say which model you tested with.

Cota is not connected to Bosch or any other maker of measuring tools.
