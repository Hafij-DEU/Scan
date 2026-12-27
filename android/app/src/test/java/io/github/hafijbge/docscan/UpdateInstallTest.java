package io.github.hafijbge.docscan;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

public class UpdateInstallTest {
    private static final byte[] FILE = "abc".getBytes(StandardCharsets.UTF_8);
    private static final String SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    @Test
    public void onlyTheFileWithTheRightHashPasses() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        long[] done = {0};
        UpdateInstall.copyChecked(new ByteArrayInputStream(FILE), out, SHA, n -> done[0] = n, () -> false);
        assertArrayEquals(FILE, out.toByteArray());
        assertEquals(3, done[0]);
        for (String other : new String[]{"", SHA.replace('b', 'c')}) {
            assertThrows(IOException.class, () -> UpdateInstall.copyChecked(new ByteArrayInputStream(FILE),
                    new ByteArrayOutputStream(), other, n -> {}, () -> false));
        }
    }

    @Test
    public void onlyAnApkOfThisAppsReleasesIsTaken() {
        String own = "https://github.com/Hafij-DEU/Scan/releases/download/v1.10.0/DocScan-1.10.0.apk";
        assertTrue(Host.ownApk(own));
        for (String other : new String[]{null, "", "https://example.com/DocScan-1.10.0.apk",
                own.replace("Hafij-DEU", "Other"), own.replace("v1.10.0", "v1.10.0/.."), own + "?x", own.replace("https", "http")}) {
            assertFalse(String.valueOf(other), Host.ownApk(other));
        }
    }

    @Test
    public void cancelStopsTheDownload() {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        assertThrows(IOException.class, () -> UpdateInstall.copyChecked(new ByteArrayInputStream(FILE), out, SHA,
                n -> {}, () -> true));
        assertEquals(0, out.size());
    }

    @Test
    public void anUpdateWaitsHalfAnHourForThePermission() {
        assertTrue(UpdateInstall.inTime(1000, 61_000));
        assertFalse(UpdateInstall.inTime(0, 31 * 60_000));
        assertFalse("the clock was set back", UpdateInstall.inTime(5000, 1000));
    }
}
