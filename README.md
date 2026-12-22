<p align="center"><img src="brand/cota.svg" width="96" alt=""></p>
<h1 align="center">Cota</h1>
<p align="center">Measure a place. Build it in 3D.</p>
<p align="center"><b><a href="https://emrailklmin.github.io/cota/">See it live</a></b> &nbsp;·&nbsp; <b><a href="https://emrailklmin.github.io/cota/app/">Open Cota</a></b> &nbsp;·&nbsp; <b><a href="https://github.com/emrailklmin/cota/releases/latest">Download for Mac</a></b> &nbsp;·&nbsp; <a href="GUIDE.md">Guide</a></p>

<a href="https://emrailklmin.github.io/cota/"><img src="site/img/tour.webp" width="100%" alt="A laser measures uneven ground, point clouds of a courtyard appear on it, and a gate, benches and lanterns are placed"></a>

A laser measures the uneven ground. Point clouds bring in the paving, house, walls and olive tree. The gate, lanterns, benches and table are 3D objects at their real size. The place is made up, but it is one real Cota project: [open the courtyard in Cota](https://emrailklmin.github.io/cota/app/#courtyard) and move things around, or [turn it by hand on the front page](https://emrailklmin.github.io/cota/).

![The same courtyard inside Cota, with a lantern selected and all layers listed](site/img/app.jpg)

## What it does
| Uneven ground, coloured by height | A sheet someone can build from |
|---|---|
| ![Measured ground with 30 spots and two laser stations, heights stretched five times](site/img/ground.jpg) | ![Printed sheet with views and lengths of a garden shed](site/img/sheet.jpg) |

- **Measure your way:** type coordinates, use only tape distances, or read a laser and let Cota work out the positions.
- **Bring in the rest:** point clouds and CAD (PLY, XYZ, LAS, STL, OBJ, DXF, STEP…) and 3D objects, matched to your measured points.
- **Work as in any 3D program:** layers with opacity and locks, box select, drag, undo.
- **Hand it over:** a printout with views, coordinates and lengths, or an export to CAD.
- **Private:** everything stays on your device. No account, nothing is sent anywhere.

## Where it comes from
Cota began while I was on vacation in Spain, and the name is a small souvenir. In Spanish, a *cota* is a measurement written on a drawing, or the height of a point on the ground.

Since then I have used it to map out point clouds of car parks, a garage, rooms indoors and digging for pipes.

## Lasers and other tools
Cota is developed with the **Bosch PLR 50 C**, over Bluetooth. Other Bosch GLM and PLR models may work, but are not tested.

You are free to connect any other tool. Every reading goes through one function:

```js
cota.reading({ mm: 4215.5, name: 'My laser' })
```

[INTEGRATIONS.md](INTEGRATIONS.md) has a Bluetooth example to start from, and ways that need no code.

## In the browser
Works in current browsers. The laser needs Chrome or Edge. Projects are kept in that browser, so use **Save to file** for anything important. For notes on site there is a [phone page](https://emrailklmin.github.io/cota/app/field.html) that also works without a signal once it has been opened.

## On a Mac
Needs a Mac with Apple silicon (M1 or later) and macOS 13 or later.

1. Download `Cota.dmg` from [the latest release](https://github.com/emrailklmin/cota/releases/latest), open it and drag Cota to Applications.
2. Open Cota. macOS says it can't check the app, because it isn't registered with Apple (that costs money every year). Close the message.
3. Go to **System Settings ▸ Privacy & Security**, scroll down and click **Open Anyway**. You do this once per version.

Only do this for apps you trust. All the code is here, and you can [build it yourself](GUIDE.md#run) instead. The app does not update by itself.

## Check before you build
Cota is a hobby project without any warranty. Check important lengths on site before you cut, order or build.

## Licence
[MIT](LICENSE). Cota uses [parts made by others](THIRD-PARTY.md), with their own licences. It is not connected to Bosch.
